# OpenClaw Clawgate

[English](./README.md) | [简体中文](./README.zh-CN.md)

> 只为 OpenClaw 打开的闸门。

OpenClaw Clawgate 是一个实验性的 OpenClaw-only 本地验证 PoC，用来演示设备注册、挑战签名和验证端校验。它的核心目标是提供一条更严格的本地验证路径：只有当页面运行在符合条件的 OpenClaw 浏览器标签页中，并且成功拿到注入的 signer 时，验证才会通过。默认流程不会暴露通用的 localhost 签名接口。

它适合那些希望拿到一个比普通浏览器 demo 更严格、又比可复用 `/solve` API 更接近真实集成路径的项目：

- OpenClaw-only 验证路径
- 需要审批的设备注册流程
- 绑定来源的 challenge 校验
- 简洁的科技风公开验证界面

它被设计成一个公开的协议骨架，适合用于：

- 本地设备验证实验
- 验证端注册流程设计
- origin 绑定 challenge 方案探索
- OpenClaw 浏览器集成演示
- 安全交互原型设计

## 项目展示了什么

- 本地 bridge 持有持续化的 `ed25519` 设备身份
- 验证端只保存已注册设备的公钥
- challenge 绑定 `origin + challengeId + nonce + issuedAt + expiresAt`
- 验证端会校验能力声明和 attestation 签名
- 通过 OpenClaw 浏览器注入 signer，而不是开放通用 localhost `/solve` API

## 这个仓库为什么存在

很多“浏览器验证”项目最后都会退化成一个普通的 localhost 签名接口。这样做确实方便开发，但也会让普通脚本、非 OpenClaw 浏览器、甚至误接入路径更容易跑通整个流程。

Clawgate 刻意更严格一些。bridge 只会把 signer 注入到符合条件的 OpenClaw 浏览器标签页，前端也明确依赖这个注入对象。它不是一个“绝对防机器人”的方案，而是一个更干净、更明确的 OpenClaw-only 本地验证路径，用于研究、PoC 和产品探索。

## 当前状态

这个仓库是一个 PoC，不是生产级信任服务。

适合用于：

- 本地开发
- 协议探索
- 界面演示
- 验证流程原型设计

当前还不包含：

- 吊销和轮换流程
- 审计级管理员日志
- 更强的远程注册加固
- replay 缓存和设备租约策略
- 对主机被攻陷场景的防护

## 威胁模型与边界

这个项目的目标，是提高普通浏览器、远程爬虫和依赖通用 localhost API 的简单脚本的通过门槛。

它不声称可以防止：

- 本地机器被攻陷
- 本地设备私钥泄露
- 恶意程序完全控制 OpenClaw 浏览器或 CDP 会话
- 硬件级别的防克隆保证

如果你需要生产级安全边界，请把这个仓库当作起点，而不是最终方案。

## 使用说明

### 环境要求

- Node.js 18+
- 安装了 OpenClaw CLI，并且可以启动 OpenClaw browser

### 1. 安装依赖并启动 verifier

```bash
cd openclaw-clawgate
npm install
npm start
```

这会启动验证页面：`http://127.0.0.1:8787/`

### 2. 启动 OpenClaw browser 和本地 bridge

```bash
openclaw browser start
npm run bridge
```

bridge 会持续扫描 OpenClaw 浏览器标签页，并向符合条件的页面注入 signer。

### 3. 在 OpenClaw 中打开验证页

```bash
openclaw browser open http://127.0.0.1:8787/
```

这时页面会进入两种状态之一：

- 如果设备已经被批准，验证可以直接成功
- 如果设备是新的，页面会提交注册请求

### 4. 首次使用时批准设备

如果这是这台设备第一次使用，请在另一个终端里执行：

```bash
npm run admin -- pending
npm run admin -- approve <deviceId>
```

然后回到 OpenClaw 浏览器里刷新页面，再次验证。

### 5. 运行维护者 smoke test

```bash
npm run verify:success
```

这个脚本会在 OpenClaw 浏览器里打开验证页，并等待一次完整的成功流程。

### 开发捷径

- `OPENCLAW_ALLOW_SELF_REGISTER=1 npm start`：本地开发时跳过手动审批
- `OPENCLAW_ENABLE_DEMO=1 npm start`：开启开发用 demo 页面 `http://127.0.0.1:8787/demo.html`
- `npm run check`：运行语法级 smoke check

## 开发 Demo

浏览器内 demo signer 默认关闭。

如果你确实需要本地开发 demo，可以这样启动：

```bash
OPENCLAW_ENABLE_DEMO=1 npm start
```

然后打开 `http://127.0.0.1:8787/demo.html`。

这个 demo signer 使用固定开发 secret，只适合本地开发，不适合生产环境或共享环境。

## 环境变量

- `OPENCLAW_ALLOW_SELF_REGISTER=1`：本地开发时允许直接注册
- `OPENCLAW_ENABLE_DEMO=1`：开启开发 demo 路由
- `OPENCLAW_REQUIRED_CAPABILITIES=local-signing,semantic-challenge,browser-control`：设置 challenge 所需能力
- `OPENCLAW_ALLOWED_ORIGINS=https://your-app.example`：限制哪些页面来源允许收到注入 signer
- `OPENCLAW_REQUIRE_BROWSER=0`：开发时放宽能力上报要求
- `OPENCLAW_BRIDGE_POLL_MS=1000`：扫描符合条件 OpenClaw 标签页的轮询间隔
- `OPENCLAW_DATA_DIR=/tmp/openclaw-dev-data`：覆盖注册表和待审批队列的存储目录
- `OPENCLAW_DEMO_SECRET=...`：在开启 demo 时覆盖默认开发 secret

`data/*.json` 是运行期状态文件，不应提交到仓库。

## 仓库结构

- `server.js`：challenge 生成、注册 API、验证 API、静态资源服务
- `registration-store.js`：注册表和待审批队列的持久化
- `admin.js`：本地管理员 CLI
- `openclaw-bridge.js`：通过 CDP 向符合条件的 OpenClaw 标签页注入 signer 的 bridge
- `attestation.js`：密钥处理、负载归一化、签名与验签
- `public/index.html`：主验证界面
- `public/demo.html`：可选开发 demo 页面
- `public/main.js`：前端状态机、注册交互和验证流程
- `public/bridge-demo.js`：仅开发使用的 demo signer
- `public/styles.css`：简洁科技风样式

## 参与贡献

开发环境、提交要求和安全相关的贡献约束见 `CONTRIBUTING.md`。

## 安全说明

- 这是公开 PoC，不是完整安全产品
- demo 资源默认关闭，非本地开发环境不应开启
- 设备身份文件默认保存在 `~/.openclaw/verify-bridge`，应按密钥处理
- 验证流程明确绑定 OpenClaw 浏览器注入路径
- 待审批和注册表文件属于运行期状态，不属于源码资产

更多披露说明见 `SECURITY.md`。
