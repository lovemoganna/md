import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_STYLE_STATE } from '../src/themes.js';
import { applyPanguSpacing, loadMathRenderer, renderWeChatHtml } from '../src/wechatRenderer.js';
import { renderTexToSvg } from '../src/mathRenderer.js';

const S = String.raw;
const render = (markdown, style) => renderWeChatHtml(markdown, { ...DEFAULT_STYLE_STATE, ...style }).html;
const text = (html) => html.replace(/<[^>]+>/g, '');

test('formulas become self-contained SVG', () => {
  for (const tex of [S`x^2`, S`\begin{array}{|c:c|}\hline a&b\\\hline\end{array}`, S`\boxed{a}`, S`\text{准确率}`]) {
    const svg = renderTexToSvg(tex, true);
    assert.match(svg, /^<svg /);
    assert.doesNotMatch(svg, /<use|class=|data-|<style/);
  }
  // Rules inside a frame are only styled by the page stylesheet in MathJax.
  assert.match(renderTexToSvg(S`\begin{array}{|c|c|}a&b\end{array}`, true), /<line fill="none" stroke-width="70"/);
});

test('macros stay inside the formula that defines them', () => {
  assert.match(renderTexToSvg(S`\newcommand{\foo}{z}\foo`, false), /<path/);
  assert.throws(() => renderTexToSvg(S`\foo`, false), { message: /Undefined control sequence/ });
});

test('formulas ask for the renderer first and show broken source later', async () => {
  const before = renderWeChatHtml('$x$', DEFAULT_STYLE_STATE);
  assert.equal(before.needsMathRenderer, true);
  await loadMathRenderer();
  const after = renderWeChatHtml(S`$x$ 与 $\frac{a}{$`, DEFAULT_STYLE_STATE);
  assert.equal(after.needsMathRenderer, false);
  assert.match(after.html, /<svg/);
  assert.match(after.html, /article-math-error[^>]*>\\frac\{a\}\{</);
});

test('LaTeX delimiters render while escaped brackets stay text', () => {
  assert.match(render(S`甲 \(a+b\) 乙`), /aria-label="a\+b"/);
  assert.match(render(S`\[` + '\n' + S`\frac{a}{b}` + '\n' + S`\]`), /class="article-math"/);
  for (const source of [S`\[TODO\] 事项`, S`见 \(附录\)`, S`\[1\] 文献`]) assert.doesNotMatch(render(source), /role="math"/);
});

test('emphasis next to Chinese text and punctuation renders', () => {
  for (const [source, strong] of [['这是**“重点”**内容', '“重点”'], ['**注意：**后面', '注意：'], ['约**100%**的人', '100%'], ['**“甲”**和**“乙”**', '“甲”']]) {
    assert.match(render(source), new RegExp(`<strong[^>]*>${strong}</strong>`));
  }
  assert.match(render('这是*“重点”*内容'), /<em[^>]*>“重点”<\/em>/);
  assert.doesNotMatch(render('x**-1 + y**2'), /<strong/);
  assert.match(render('`**“甲”**乙`'), /\*\*“甲”\*\*乙/);
});

test('notes are numbered in reading order and never lose text', () => {
  const html = render('甲[^b]，乙[^a]，丙[^b]，丁[^none]。\n\n[^a]: 注释 **甲**\n[^b]: 第一行\n    第二行\n[^c]: 没有引用\n## 标题');
  assert.match(text(html), /甲\[注1\]，乙\[注2\]，丙\[注1\]，丁\[\^none\]/);
  assert.match(text(html), /\[注1\] 第一行\s*第二行.*\[注2\] 注释 甲.*\[注3\] 没有引用/s);
  assert.match(html, /<h2[^>]*>.*标题/s);
});

test('front matter is hidden and a leading rule is kept', () => {
  assert.doesNotMatch(text(render('---\ntitle: 我的文章\ntags:\n  - a\n---\n\n正文')), /title|tags/);
  assert.match(render('---\n\n正文\n\n---'), /article-divider/);
  assert.match(text(render('---\n正文没有冒号\n---')), /正文没有冒号/);
});

test('chemical subscripts stay subscripts and identifiers are joined', () => {
  assert.match(render('H<sub>2</sub>O 与 x<sub>1</sub>'), /H<sub>2<\/sub>O.*x<sub>1<\/sub>/);
  assert.match(render('account<sub>id</sub> 与 table<sub>2</sub>'), /account_id.*table_2/);
});

test('callout titles accept Markdown', () => {
  assert.match(render('> [!NOTE] 标题 **粗**\n> 正文'), /标题 <strong/);
});

test('header and footer text is escaped', () => {
  assert.match(render('正文', { enableHeaderCard: true, headerTag: '<img src=x>' }), /&lt;img src=x&gt;/);
});

test('spacing leaves code, formulas, addresses and tags untouched', () => {
  assert.equal(applyPanguSpacing('中文abc测试2次'), '中文 abc 测试 2 次');
  for (const source of [
    '![](/图片1张.png)', '[甲](https://example.com/中文abc)', 'https://example.com/路径a', '<img src="图1.png">',
    '~~~js\nconst 变量a=1\n~~~', '```\n变量a\n```', '`变量a`', '$变量a$', '$$\n变量a\n$$', S`\(变量a\)`, '[甲]: /图片1张.png',
  ]) assert.equal(applyPanguSpacing(source), source);
});

test('a section between two rules is not front matter', () => {
  for (const source of [
    '---\n# 本周资讯\n\n- [文章一](https://a.com/1)\n\n---\n\n正文',
    '---\n\nNote: 本文首发于知乎\n\n---\n\n正文',
    '---\n- 时间：10:30\n- 地点: 北京\n---\n\n正文',
  ]) assert.match(text(render(source)), /本周资讯|首发于知乎|10:30/);
});

test('multiplication and significance asterisks stay literal', () => {
  for (const source of ['系数为 0.32**，0.45**，均显著。', '总价=5*（3+2）*4 元', '先算 2**(n-1)，再算 3**(m-1)。', '姓名*、联系方式（手机）*、邮箱']) {
    assert.equal(text(render(source)), source);
  }
});

test('commands known from KaTeX and Chinese notes render', () => {
  for (const tex of [S`\bm{x}`, S`\R\N\Z`, S`\argmax_x \argmin`, S`\llbracket x\rrbracket`, S`\tg x+\sh x`, S`\xlongequal{a}`, S`\Alpha\infin`, S`a=b\nonumber`, S`a=b \tag {1}`, S`\providecommand{\q}{1}\q`, S`\oiint_S f`, S`\fcolorbox{red}{blue}{x}`]) {
    assert.match(renderTexToSvg(tex, true), /^<svg/, tex);
  }
  const first = renderTexToSvg(S`E=mc^2 \label{eq:1}`, true);
  assert.match(renderTexToSvg(S`E=mc^2+1 \label{eq:1}`, true), /^<svg/);
  assert.match(first, /^<svg/);
});

test('a formula number written first still ends up last', () => {
  assert.equal(renderTexToSvg(S`\tag{1}x`, true), renderTexToSvg(S`x\tag{1}`, true));
});

test('notes after one character do not split the paragraph', () => {
  assert.doesNotMatch(render('见[^1]的说明。\n\n[^1]: 注释'), /见<br/);
  assert.match(render('`[^1]: x` 是写法'), /<code[^>]*>\[\^1\]: x<\/code>/);
});

test('escaped references and identifiers are not formulas', () => {
  for (const source of [
    S`\[1\] Devlin J. BERT\[J\]. https://doi.org/10.1000/a_b \[2024-01-01\]`, S`\[HTTP\_PROXY\]`, S`\[2024\_Q1\]`, S`foo\(x, y\)`,
  ]) {
    const html = render(source);
    assert.doesNotMatch(html, /role="math"/, source);
    assert.equal(text(html), source.replaceAll('\\', ''));
  }
});

test('note text ends at rules and formulas, and repeated labels keep both texts', () => {
  assert.match(render('甲[^1]\n\n[^1]: 说明\n---\n后文'), /article-divider[\s\S]*后文[\s\S]*article-notes/);
  assert.match(text(render('甲[^1]\n\n[^1]: 一\n[^1]: 二')), /\[注1\] 一.*\[注2\] 二/s);
});

test('spacing keeps note and reference labels matching', () => {
  assert.equal(applyPanguSpacing('甲[^注1]。\n\n[^注1]: 说明'), '甲[^注1]。\n\n[^注1]: 说明');
  const reference = '[教程][中文doc]，[中文doc]\n\n[中文doc]: https://a.com';
  assert.equal(applyPanguSpacing(reference), reference);
  assert.equal(applyPanguSpacing('按 ` 键打开。\n\n使用 `变量a` 打印'), '按 ` 键打开。\n\n使用 `变量a` 打印');
});

test('more subscripts survive', () => {
  for (const [base, sub] of [['2H', '2'], ['TiO', '2'], ['log', '2'], ['V', 'max'], ['x', '0']]) assert.match(render(`${base}<sub>${sub}</sub>`), new RegExp(`${base}<sub>${sub}</sub>`));
});

test('formula labels avoid sequences that the sanitizer rejects', () => {
  assert.doesNotMatch(render(S`$$x\in[0,1]>0$$`), /\]&gt;/);
});

test('reference titles are plain text', () => {
  assert.match(text(render('[**粗** `码`](https://a.com)', { footnoteLinks: true })), /\[1\] 粗 码/);
});

test('row breaks and attached LaTeX delimiters render', () => {
  assert.match(render(S`\[ f=\begin{cases}1\\[4pt]0\end{cases} \]`), /class="article-math"/);
  for (const source of [S`R\(^2\)`, S`5\(\mu\)m`, S`3\(\sigma\)准则`]) assert.match(render(source), /role="math"/, source);
  for (const source of [S`\(optional\)`, S`\[HTTP_PROXY\] 变量`, S`数组 \[a=1\]`, S`正则 \[a-z\]\[^0-9\]`]) assert.doesNotMatch(render(source), /role="math"/, source);
});

test('Chinese multiplication stays literal and bracketed phrases become bold', () => {
  for (const source of ['总价=单价*（1+税率）*数量', '单价*数量（件）*折扣', '5 *（3+2）*4', 'x**-1，y**2，', '注：***p<0.01，**p<0.05，*p<0.1。', '***表示1%水平显著，**表示5%水平显著，*表示10%水平显著', '系数0.12***（3.45）、0.08**（2.10）和0.05*（1.70）。', '“张三”*和“李四”*均为化名', '《甲》*与《乙》*为重点推荐', '注：*为必填项。*为选填项。', '10*“系数”*2', 'f(**kwargs)，g(**opts)，']) assert.equal(text(render(source)).replaceAll('&lt;', '<'), source);
  for (const source of ['使用API**（应用程序接口）**完成', '见[文档](https://a.com)**（必读）**后', '使用**.NET**开发', '（1）**（重点）**讲']) assert.match(render(source), /<strong/, source);
});

test('several bold phrases on one line all render', () => {
  for (const source of ['支持**“iOS”**和**“Android”**', '- **`git add`**和**`git commit`**', '**$x$**和**$y$**']) assert.equal(render(source).match(/<strong/g)?.length, 2, source);
});

test('formulas pasted from chat assistants render', () => {
  for (const source of [S`\[ 准确率 = \frac{TP}{TP+FP} \]`, S`\[ P(A|B) \]`, S`\[ x > 0 \]`, S`其中 \( x, y, z \) 与`, S`矩阵 \(Q, K, V\)`, S`公式如下：\[ F = ma \]`]) assert.match(render(source), /role="math"/, source);
  for (const source of [S`\( optional \)`, S`\[ 可选 \]`]) assert.doesNotMatch(render(source), /role="math"/, source);
});

test('a capitalised note between rules stays visible', () => {
  assert.match(text(render('---\nNote: 本文首发于知乎\n---\n\n正文')), /本文首发于知乎/);
});

test('notes in callouts are listed once and stop before following blocks', () => {
  const html = render('> [!NOTE] 标题\n> 文[^1]\n>\n> [^1]: 注文');
  assert.equal(html.match(/注文/g).length, 1);
  assert.match(render('甲[^1]\n\n[^1]: 说明\n标题\n==='), /<h1[\s\S]*article-notes/);
  assert.match(render('甲[^1]\n\n[^1]: 说明\n<div>块</div>'), /<div>块[\s\S]*article-notes/);
});

test('two formula numbers stay on their own rows', () => {
  const height = (tex) => Number(/height: ([\d.]+)em/.exec(renderTexToSvg(tex, true))[1]);
  const single = height('a=b');
  for (const rows of [S`a=b\\c=d`, S`a=b\tag{1}\\c=d\tag{2}`, S`a&=b\\c&=d`, S`a \newline b`, S`\color{red} a=1 \\ b=2`]) assert.ok(height(rows) > single * 2.5, rows);
  assert.equal(height(S`a=b\\`), single);
  assert.equal(height(S`\left(\begin{matrix}1\\2\end{matrix}\right)`), height(S`{\left(\begin{matrix}1\\2\end{matrix}\right)}`));
  for (const tex of [S`\left\lang x\right\rang`, S`\norm{x}`, S`\sout{x}`]) assert.match(renderTexToSvg(tex, false), /^<svg/);
});

test('hidden front matter is reported', () => {
  assert.equal(renderWeChatHtml('---\ntitle: a\n---\n\n正文', DEFAULT_STYLE_STATE).frontMatterHidden, true);
  assert.equal(renderWeChatHtml('正文', DEFAULT_STYLE_STATE).frontMatterHidden, false);
});
