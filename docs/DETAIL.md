# DeepSeek 计费状态

在输入框下方显示一行 DeepSeek 计费状态，点击展开详细面板。

## 显示内容

- **当前时段**：高峰时段 / 空闲时段，并给出距离下一次切换的实时倒计时。
- **token 价格**：当前时段下 `deepseek-flash`（V4.1 Flash）的输入与输出价格，单位「元 / 百万 tokens」；展开面板可看到 `deepseek-flash` 与 `deepseek-v4-pro` 在空闲、高峰两个时段的缓存命中输入、未命中输入与输出价格。
- **账号余额**：DeepSeek 开放平台（api.deepseek.com）的账户总余额，以及赠送余额、充值余额和更新时间。

## 时段规则

高峰时段为北京时间（UTC+8）周一至周五 **9:00–12:00、14:00–18:00**，中国大陆法定节假日除外；其余时间（含 12:00–14:00 午间、周末与法定节假日全天）都是空闲时段。空闲时段价格是高峰时段价格的一半。

插件内置 2026、2027 年国务院办公厅公布的中国大陆法定节假日安排，用于把节假日整天判定为空闲时段；新一年的安排公布后，可在插件配置的 `holidays` 中追加日期。

## 配置 API Key 与余额

余额来自 `GET https://api.deepseek.com/user/balance`，需要一个 DeepSeek 开放平台 API Key：

1. 在 [platform.deepseek.com](https://platform.deepseek.com) 创建 API Key。
2. 在面板底部粘贴并保存。密钥写入本机凭据存储（`$DSH_HOME/.credentials.yaml`）的 `DEEPSEEK_API_KEY` 引用，不会写入插件配置；保存后重启软件仍然有效，不需要重新填写。
3. 想在面板之外配置，可以二选一：
   - 把 `DEEPSEEK_API_KEY=sk-...` 写进 `$DSH_HOME/.env`（对所有 profile、每次启动都生效），或
   - 用启动环境变量提供（系统环境变量、启动脚本、快捷方式均可）。

   存取优先级：凭据文件 > 启动环境变量 > 项目 `.env` > `$DSH_HOME/.env`。凭据文件里的值优先于 `.env`；想改用 `.env` 时先点「清除」，或直接删掉 `refs` 里的 `DEEPSEEK_API_KEY`。

清除密钥后，余额区域会回到未配置状态，时段与价格仍照常显示。

## 配置项

插件行位于 profile 的 `cordis.patch.yml`，`config` 支持：

| 字段 | 默认值 | 说明 |
|:--|:--|:--|
| `apiKeyEnv` | `DEEPSEEK_API_KEY` | 读取/保存 API Key 的凭据引用名 |
| `refreshSeconds` | `300` | 余额缓存有效期（30–3600 秒） |
| `apiBaseUrl` | `https://api.deepseek.com` | 余额请求的 API 基地址 |
| `currency` | `CNY` | 价格表货币：`CNY` 或 `USD` |
| `holidays` | `[]` | 追加的法定节假日日期（`YYYY-MM-DD`） |
| `apiKey` | 空 | 直接提供 API Key；明文写入配置，仅作兜底 |

## 已知限制

- 价格与节假日是插件内置的数据；DeepSeek 调整价格后需要更新插件。余额金额始终来自接口实时返回。
- 余额只反映 **DeepSeek 开放平台账号**。如果当前会话用的是第三方兼容网关（例如本机配置的 `shusheng` 提供方），该网关的计费与这里显示的官方价格、官方余额无关。
- 详细面板浮在输入框上方，点击胶囊或按 Esc 关闭；窄窗口下胶囊文字与价格行会自动换行。
