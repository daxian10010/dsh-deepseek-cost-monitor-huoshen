# dsh-deepseek-cost-monitor

DeepSeek billing period, token prices and account balance, live in the composer dock.

[中文说明](#中文) · [Install](#install) · [Configuration](#configuration) · [Limitations](#limitations)

![The billing panel in the dark theme: the current period and its countdown, the session's provider and model, per-million-token prices for both models in both periods, and the account balance — with the status pill in the composer dock below](https://raw.githubusercontent.com/Criss-777/dsh-deepseek-cost-monitor/main/assets/screenshot-dark.png)

![The same panel in the light theme](https://raw.githubusercontent.com/Criss-777/dsh-deepseek-cost-monitor/main/assets/screenshot-light.png)

## What it shows

One ambient row below the composer, next to the shipped usage pills:

```
● 空闲时段 · 距高峰 13小时57分 · Flash 输入 ¥1 · 输出 ¥4 · 账号余额 ¥41.76
```

![The pill sitting under the composer, in the dark theme](https://raw.githubusercontent.com/Criss-777/dsh-deepseek-cost-monitor/main/assets/screenshot-composer-dark.png)

Click it to expand a panel with:

- **Billing period** — peak or off-peak, with a live countdown to the next switch and a Beijing-time clock;
- **Price table** — `deepseek-flash` and `deepseek-v4-pro`, both periods, cache-hit / cache-miss / output, per 1M tokens. The row in effect is highlighted;
- **This session** — the provider and model the session is pinned to, and whether that route bills the DeepSeek balance. A session keeps its model from creation, so this is how you notice that a session is still running on `deepseek-flash` after switching the default;
- **Account balance** — total, granted and topped-up balance with the last refresh time, plus a manual refresh.

Press `Tab`, `Esc`, click the pill or click anywhere outside the panel to close it.

## Install

From the DeepSeek Harness sidebar: **Plugins → Add plugin**, then either the npm name or the repository:

```
dsh-deepseek-cost-monitor
```

or

```
github:Criss-777/dsh-deepseek-cost-monitor
```

After installing, open **Plugins** and enable **DeepSeek billing status**.

## Configuration

The plugin row lives in the profile's `cordis.patch.yml`. Override `config` there:

| Field | Default | Meaning |
|:--|:--|:--|
| `apiKeyEnv` | `DEEPSEEK_API_KEY` | Credential reference used for the balance request |
| `refreshSeconds` | `300` | Balance cache lifetime, 30–3600 seconds |
| `apiBaseUrl` | `https://api.deepseek.com` | Base URL of the balance endpoint |
| `currency` | `CNY` | Price table currency, `CNY` or `USD` |
| `holidays` | `[]` | Extra public holidays (`YYYY-MM-DD`) treated as off-peak |
| `apiKey` | empty | Inline API key, plain text; last resort only |
| `huoshenBaseUrl` | `https://huoshenai.net` | Base URL of the Huoshen AI dashboard API |
| `huoshenEmailEnv` | `HUOSHEN_DASHBOARD_EMAIL` | Credential reference for the Huoshen AI dashboard account email |
| `huoshenPasswordEnv` | `HUOSHEN_DASHBOARD_PASSWORD` | Credential reference for the Huoshen AI dashboard account password |

## Huoshen AI balance

When the current session's provider id contains `huoshen` (case-insensitively), the monitor reads the Huoshen AI dashboard account balance instead of the DeepSeek balance, and hides the DeepSeek-only period, price and API-key sections. This includes provider ids such as `huoshen-openai`. The balance is obtained by signing in with the `HUOSHEN_DASHBOARD_EMAIL` and `HUOSHEN_DASHBOARD_PASSWORD` credentials (or the names set through `huoshenEmailEnv` / `huoshenPasswordEnv`) and reading `/api/v1/auth/me`. Keep those credentials in the local credential store or the environment, never in the plugin configuration.

## Balance and the API key

**No API key is needed when you are signed in.** The plugin reads the balance through DSH's own account service (`ctx.deepseekAccount.getBalance()`), which sends the stored sign-in grant to `platform.deepseek.com` — the same numbers the console shows, same source, no extra credential.

The API key is only a fallback, used when there is no signed-in account or the account read fails. In that case the balance comes from `GET /user/balance` on the DeepSeek open platform and needs a key: paste one into the panel and it is stored in the local credential store under `DEEPSEEK_API_KEY`, never in plugin configuration. `DEEPSEEK_API_KEY` in `$DSH_HOME/.env` or in the launch environment works too.

Resolution order for the fallback: credential store → launch environment → project `.env` → `$DSH_HOME/.env`.

Without either, the period, prices and session line still work; only the balance shows `—`.

## Billing periods

Peak hours are **Mon–Fri 09:00–12:00 and 14:00–18:00 Beijing time (UTC+8)**, excluding Chinese mainland public holidays; everything else — the 12:00–14:00 midday gap, weekends and holidays — is off-peak. Off-peak prices are half of peak prices.

The plugin ships the State Council holiday schedules for 2026 and 2027. Add future dates through `holidays`.

## Limitations

- Prices and holidays are built into the plugin (`pure.js`); a pricing change needs a plugin update. The built-in tables cover through 2027 — past that the panel says so instead of silently mispricing. Balance amounts always come from the live source.
- The balance reflects the **DeepSeek open-platform account**. If your session runs through a third-party compatible gateway, its billing is unrelated to the official prices and balance shown here — the **This session** line states whether the current route bills that balance.
- A session keeps the model it was created with. Changing the default model only affects sessions created afterwards; the **This session** line is how you spot one that kept an older choice.
- If the browser cannot supply the session id, the panel falls back to the most recently written session and labels the section **Most recent session** rather than pretending it is the current one.

## Security

The three local routes (`/status`, `/refresh`, `/key`) are guarded by the Host admission layer: every request goes through `connection.requestRejection`, which applies DSH's own Host/Origin checks **and** browser credential authentication, so a page on another origin — including one that rebinds its DNS name to loopback — cannot drive them. On a Host without that service the plugin falls back to a same-Origin-or-no-Origin check.

Nothing secret is readable this way: there is no endpoint that returns the stored key. `/key` only accepts a value from the authenticated page.

## Token cost

**Zero.** The plugin registers no model tool, adds no system-prompt section and injects nothing into a session, so it never touches a model request. Its only traffic is the local host routes, plus one account-balance read per `refreshSeconds` (300 by default) that uses the existing sign-in grant or, as a fallback, `GET /user/balance` — neither is billed by tokens.

## Tests

```bash
node test/pure.test.mjs      # 13 unit tests: periods, holidays, weekends, money, wallets, cost, data year
node test/client-smoke.mjs   # renders the whole panel with stubbed React
node test/dict-check.mjs     # every t('key') is declared, every declared key is used
```

The server half, the client half and the pure facts are separate files: `index.js`, `client.js` and `pure.js`. Only `pure.js` is unit-tested, because it is the only part without a clock, a filesystem or a network.

## Compatibility

Declares `engines.dsh: ">=0.2.2-rc.5"` and is tested with DeepSeek Harness `0.2.2-rc.5` on Windows — that is the first release where `connection.requestRejection` is available from a bundle. The plugin uses only the public `webServer` and `connection` services, the credential store and the composer dock slot.

## License

MIT © Criss-777

---

More detail than the summary below: [docs/GUIDE.md](docs/GUIDE.md).

---

## 中文

在输入框下方实时显示 DeepSeek 的**计费时段、token 价格与账号余额**，点击展开详情。

- **时段**：高峰 / 空闲，带距下次切换的倒计时与北京时间时钟；
- **价格**：`deepseek-flash` 与 `deepseek-v4-pro` 两个模型 × 两个时段的缓存命中 / 未命中 / 输出价格，单位为每百万 tokens，当前生效的一行高亮；
- **当前会话**：这个会话固定使用的提供方与模型，以及它是否扣 DeepSeek 余额。会话的模型在创建时就定了，换默认模型不会改写已有会话——这一行就是用来发现“明明换了模型却还在扣余额”的；
- **余额**：总余额、赠送、充值、更新时间，可手动刷新。

按 `Tab`、`Esc`、点胶囊或点面板外任意位置都能收起。

安装：侧边栏 **Plugins → Add plugin**，输入 `dsh-deepseek-cost-monitor` 或 `github:Criss-777/dsh-deepseek-cost-monitor`，然后启用。

**登录状态下不需要 API Key**：余额通过 DSH 自己的账号服务读取，用的是已保存的登录凭据，数字与平台控制台同源。只有未登录或账号读取失败时，才回退到 `GET /user/balance` 并需要一把 [platform.deepseek.com](https://platform.deepseek.com) 的 API Key（粘贴到面板，写入本机凭据存储，不进插件配置）。

高峰时段为北京时间周一至周五 9:00–12:00、14:00–18:00（法定节假日除外），其余为空闲时段；空闲价是高峰价的一半。插件内置 2026、2027 年节假日安排。

**不消耗任何 token**：插件不注册模型工具、不添加系统提示词、不向会话注入内容，唯一的外网请求是每 `refreshSeconds`（默认 300 秒）一次的余额读取，用的是已登录凭据或备用的余额接口，都不按 token 计费。

**火神AI 余额与按模型切换**：当“当前会话”的提供方 ID 包含 `huoshen`（不区分大小写）时，例如 `huoshen-openai`，插件会显示火神AI 仪表盘账户的美元余额，并隐藏 DeepSeek 专属的计费时段、价格表和 API Key 区块；切回不含 `huoshen` 的提供方时恢复原来的显示。火神余额先用 `HUOSHEN_DASHBOARD_EMAIL` 与 `HUOSHEN_DASHBOARD_PASSWORD` 两个凭据登录其仪表盘，再读取 `/api/v1/auth/me`。账号凭据只应保存在本机凭据存储或环境变量中，不要写进插件配置。

**路由安全**：三个本地路由（`/status`、`/refresh`、`/key`）都经过宿主准入层 `connection.requestRejection`，由 DSH 自己做 Host / Origin 校验与浏览器凭据认证；其他源的网页（包括把域名重绑定到回环地址的那种）无法驱动它们。宿主没有该服务时，退回原来的同源判断。没有任何接口能读出已保存的密钥。

需要 DeepSeek Harness `>=0.2.2-rc.5`（该版本起可从 bundle 内使用 `connection.requestRejection`）。
