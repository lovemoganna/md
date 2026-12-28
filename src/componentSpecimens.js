import bamboo from './assets/wind-in-bamboo.jpg';

export const COMPONENT_SPECIMENS = {
  heading: `# 墨竹与留白

一幅画的节奏，始于纸面上第一笔墨迹。

## 看见笔势

标题之间的留白，为每一层内容标出停顿。

### 从浓到淡

把正文放在标题旁边试读，层次会更容易判断。

#### 细读一笔

墨色深处，也需要留一点空白。`,
  list: `- 观察墨色的浓淡层次。
- 记录叶片的朝向与疏密。
- 留意笔画之间的空白。

1. 先定主枝。
2. 再补侧枝和竹叶。
3. 最后检查整幅画的疏密。

- [x] 检查列表缩进
- [ ] 检查手机端长句换行`,
  quote: `> 有墨处见笔，无墨处见纸。一个段落也有自己的疏密。

> [!TIP] 读到这里可以停一停
> 引用适合保留原话，提示卡适合突出可执行的信息。`,
  image: `![《风竹图》，明代早期，纽约大都会艺术博物馆藏](${bamboo})

[馆藏介绍](https://www.metmuseum.org/art/collection/search/51568)`,
  table: `| 项目 | 观察 | 记录 |
| :--- | :--- | ---: |
| 墨色 | 浓墨与淡墨交替 | 3 层 |
| 竹叶 | 由疏到密，留出呼吸空间 | 12 组 |
| 纸面 | 保留未着墨的区域 | 40% |`,
  code: [
    '段落中可以使用 `lineHeight` 标出参数名。',
    '\u0060\u0060\u0060js',
    'const proof = { width: 420, fontSize: 16, lineHeight: 1.9 };',
    'console.log(proof.width, proof.lineHeight);',
    '\u0060\u0060\u0060',
  ].join('\n'),
  math: String.raw`设正文行高为 $h$，字号为 $s$，行高系数为 $k$。

$$h = s\cdot k\qquad k\in[1.5,2.05]$$

在窄屏上也可以检查分式。

$$\frac{1}{n}\sum_{i=1}^{n}x_i$$`,
  emphasis: `正文用**加粗**标出重点，用*斜体*表示书名或语气，用~~删除线~~划掉旧说法，用==高亮==留下阅读痕迹。`,
  link: `正文可以链接到[大都会艺术博物馆的馆藏页面](https://www.metmuseum.org/art/collection/search/51568)。

开启脚注后，正文保留编号，网址列在文末。作者也可以写下注释[^馆藏]。

[^馆藏]: 馆藏页可以在浏览器里打开。`,
  divider: `第一节到这里结束。

---

下一节从这里开始。用分割线预留一次清晰的停顿。`,
};
