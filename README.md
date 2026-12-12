# dsh-deepseek-cost-monitor

DeepSeek billing period, token prices and account balance, live in the composer dock.

[中文说明](#中文) · [Install](#install) · [Configuration](#configuration) · [Limitations](#limitations)

## What it shows

One ambient row below the composer, next to the shipped usage pills:

```
● 空闲时段 · 距高峰 13小时57分 · Flash 输入 ¥1 · 输出 ¥4 · 账号余额 ¥41.76
```

Click it to expand a panel with:

- **Billing period** — peak or off-peak, with a live countdown to the next switch and a Beijing-time clock;
- **Price table** — `deepseek-flash` and `deepseek-v4-pro`, both periods, cache-hit / cache-miss / output, per 1M tokens. The row in effect is highlighted;
- **Account balance** — total, granted and topped-up balance with the last refresh time, plus a manual refresh.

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

## Balance and the API key

The balance comes from `GET /user/balance` on the DeepSeek open platform, which needs an API key. Paste one into the panel: it is stored in the local credential store under `DEEPSEEK_API_KEY`, never in plugin configuration. `DEEPSEEK_API_KEY` in `$DSH_HOME/.env` or in the launch environment works too.

Resolution order: credential store → launch environment → project `.env` → `$DSH_HOME/.env`.

Without a key the period and prices still work; only the balance shows `—`.

## Billing periods

Peak hours are **Mon–Fri 09:00–12:00 and 14:00–18:00 Beijing time (UTC+8)**, excluding Chinese mainland public holidays; everything else — the 12:00–14:00 midday gap, weekends and holidays — is off-peak. Off-peak prices are half of peak prices.

The plugin ships the State Council holiday schedules for 2026 and 2027. Add future dates through `holidays`.

## Limitations

- Prices and holidays are built into the plugin; a pricing change needs a plugin update. Balance amounts always come from the live API.
- The balance reflects the **DeepSeek open-platform account**. If your session runs through a third-party compatible gateway, its billing is unrelated to the official prices and balance shown here.
- The panel floats above the composer; press `Esc` or click the pill to close it.

## Security

The three local routes (`/status`, `/refresh`, `/key`) are guarded by the Host admission layer: every request goes through `connection.requestRejection`, which applies DSH's own Host/Origin checks **and** browser credential authentication, so a page on another origin — including one that rebinds its DNS name to loopback — cannot drive them. On a Host without that service the plugin falls back to a same-Origin-or-no-Origin check.

Nothing secret is readable this way: there is no endpoint that returns the stored key. `/key` only accepts a value from the authenticated page.

## Token cost

**Zero.** The plugin registers no model tool, adds no system-prompt section and injects nothing into a session, so it never touches a model request. Its only network traffic is the local host routes plus `GET /user/balance`, an account endpoint that is not billed by tokens.

## Compatibility

Declares `engines.dsh: ">=0.2.2-rc.5"` and is tested with DeepSeek Harness `0.2.2-rc.5` on Windows — that is the first release where `connection.requestRejection` is available from a bundle. The plugin uses only the public `webServer` and `connection` services, the credential store and the composer dock slot.

## License

MIT © Criss-777

---

## 中文

在输入框下方实时显示 DeepSeek 的**计费时段、token 价格与账号余额**，点击展开详情。

- **时段**：高峰 / 空闲，带距下次切换的倒计时与北京时间时钟；
- **价格**：`deepseek-flash` 与 `deepseek-v4-pro` 两个模型 × 两个时段的缓存命中 / 未命中 / 输出价格，单位为每百万 tokens，当前生效的一行高亮；
- **余额**：总余额、赠送、充值、更新时间，可手动刷新。

安装：侧边栏 **Plugins → Add plugin**，输入 `dsh-deepseek-cost-monitor` 或 `github:Criss-777/dsh-deepseek-cost-monitor`，然后启用。

余额需要 [platform.deepseek.com](https://platform.deepseek.com) 的 API Key，直接粘贴到面板即可——密钥写入本机凭据存储，不进插件配置。

高峰时段为北京时间周一至周五 9:00–12:00、14:00–18:00（法定节假日除外），其余为空闲时段；空闲价是高峰价的一半。插件内置 2026、2027 年节假日安排。

**不消耗任何 token**：插件不注册模型工具、不添加系统提示词、不向会话注入内容，唯一的外网请求是免费的余额查询接口。

**路由安全**：三个本地路由（`/status`、`/refresh`、`/key`）都经过宿主准入层 `connection.requestRejection`，由 DSH 自己做 Host / Origin 校验与浏览器凭据认证；其他源的网页（包括把域名重绑定到回环地址的那种）无法驱动它们。宿主没有该服务时，退回原来的同源判断。没有任何接口能读出已保存的密钥。

需要 DeepSeek Harness `>=0.2.2-rc.5`（该版本起可从 bundle 内使用 `connection.requestRejection`）。
