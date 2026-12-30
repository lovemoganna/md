import { waitLimits } from './imageWait.js';

/**
 * Runs one export at a time. The lock is given back when the export ends,
 * when it stops making progress, or when another export of changed content
 * is asked for. An export that lost the lock finds `job.live` false.
 */
export function createExportLock({ onBusy = () => {}, onStalled = () => {} } = {}) {
  let current = null;

  const release = (job) => {
    clearTimeout(job.timer);
    job.live = false;
    if (current === job) current = null;
  };

  return {
    get busy() { return current !== null; },

    async run(key, work) {
      if (current?.key === key) {
        onBusy();
        return;
      }
      if (current) {
        const { abandon } = current;
        release(current);
        abandon();
      }
      const job = {
        key,
        live: true,
        timer: 0,
        /** Note progress. Throws once the export has been abandoned. */
        step() {
          if (!job.live) throw new Error('Export was abandoned');
          clearTimeout(job.timer);
          job.timer = setTimeout(() => {
            release(job);
            onStalled();
            job.abandon();
          }, waitLimits.stalled);
        },
      };
      const abandoned = new Promise((resolve) => { job.abandon = resolve; });
      current = job;
      job.step();
      try {
        await Promise.race([Promise.resolve().then(() => work(job)), abandoned]);
      } finally {
        release(job);
      }
    },
  };
}
