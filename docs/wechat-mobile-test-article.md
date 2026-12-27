# 墨韵手机微信验收稿

这篇文稿只用于预览验收，请不要发表。

## 外链

1. 普通外链：[DuckDB 首页](https://duckdb.org/)。
2. 带定位的外链：[Python json 编码器](https://docs.python.org/3/library/json.html#encoders-and-decoders)。
3. 重复外链：再次提到 [DuckDB 首页](https://duckdb.org/)，编号应与第 1 条相同。
4. 直接写出的网址：<https://duckdb.org/docs/stable/>
5. 对照用的公众号文章：[一篇公众号文章](https://mp.weixin.qq.com/s/E8bHuN4sutUKqw6z__ox4A)。

## 行内代码

用 `SELECT 1;` 测试连接，再用 `json.dumps(data, ensure_ascii=False)` 输出中文。

## SQL：缩进与空行

```sql
CREATE TABLE account (
    account_id    INTEGER PRIMARY KEY,
    account_name  VARCHAR NOT NULL,
    balance       DECIMAL(18,2) DEFAULT 0.00
);

SELECT
    account_name,
    CASE
        WHEN balance > 0 THEN '有余额'
        ELSE '无余额'
    END AS status
FROM account;
```

## Python：缩进决定能否运行

```python
import json

def summarize(rows):
    total = 0
    for row in rows:
        if row["balance"] > 0:
            total += row["balance"]

    return {"count": len(rows), "total": total}

print(json.dumps(summarize([{"balance": 3}, {"balance": 4}])))
```

## JavaScript：超长单行

```js
const report = rows.filter((row) => row.balance > 0).map((row) => ({ id: row.account_id, name: row.account_name, balance: row.balance.toFixed(2) }));
console.log(report);
```

## Shell：短命令

```bash
duckdb demo.db "SELECT 42 AS answer;"
```

## 长代码：超过一屏

```python
from dataclasses import dataclass


@dataclass
class Account:
    account_id: int
    name: str
    balance: float = 0.0


class Ledger:
    def __init__(self):
        self.accounts = {}

    def add(self, account):
        if account.account_id in self.accounts:
            raise ValueError("duplicate account")
        self.accounts[account.account_id] = account

    def transfer(self, source, target, amount):
        if amount <= 0:
            raise ValueError("amount must be positive")
        if self.accounts[source].balance < amount:
            raise ValueError("insufficient balance")
        self.accounts[source].balance -= amount
        self.accounts[target].balance += amount

    def total(self):
        return sum(item.balance for item in self.accounts.values())


ledger = Ledger()
ledger.add(Account(1, "现金", 100.0))
ledger.add(Account(2, "储蓄", 50.0))
ledger.transfer(1, 2, 30.0)

for item in ledger.accounts.values():
    print(item.name, item.balance)

print("合计", ledger.total())
```

## 公式：行内、独立、超宽与多行

行内公式 $E=mc^2$ 与 $\frac{a}{b}$ 应和文字对齐。

$$\hat{\theta}=\arg\max_\theta \prod_{i=1}^{N}p(x_i\mid\theta)$$

$$f(x)=\frac{a_0}{2}+\sum_{n=1}^{\infty}\left(a_n\cos\frac{n\pi x}{L}+b_n\sin\frac{n\pi x}{L}\right),\quad a_n=\frac{1}{L}\int_{-L}^{L}f(x)\cos\frac{n\pi x}{L}\,dx$$

$$a^2-b^2=(a+b)(a-b)\tag{1}\\(a+b)^2=a^2+2ab+b^2\tag{2}$$

$$\begin{array}{|c|c|}\hline a&b\\\hline c&d\\\hline\end{array}$$
