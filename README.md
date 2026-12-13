<p align="center">
  <a href="https://example.com" target="_blank" rel="noopener noreferrer">
    <img width="160" height="160" src="./app/public/favicon.ico" alt="Byerun">
  </a>
</p>

<h1 align="center"/>Byerun <sup><em>web</em></sup></h1>

<p align="center">
Goodbye Unirun - 校园跑助手🏃‍♂️
</p>
<p align="center">
<i>开源免费 · 简单好用 · 持续更新</i>
</p>

## 前言

好久不见，休整了一番再次上线，希望能够帮助到你。❤

本项目始终坚持开源免费，由各个热心开发者和赞助伙伴维护。

官方接口脆弱，且用且珍惜。


## 开发

进入项目文件夹:

```bash
cd app
```

安装依赖:

```bash
npm install
```

开发调试:

```bash
npm run dev
```

构建:

```bash
npm run build
```

### 网页端官方源中继

官方源 `https://run-lb.tanmasports.com/v1` 只放行 `content-type` / `token` 两个跨域头，
网页端带 `appKey` / `sign` 的请求会被浏览器预检拦下（APP 原生请求不受同源策略约束，
所以只有移动端能直连）。要跑网页版就配一个同源反代：

```bash
# app/.env
VITE_OFFICIAL_RELAY_URL=https://api-relay.example.com
```

现成的三套实现：

- Cloudflare Pages Functions：`functions/api/[[path]].js`，跟站点一起部署，线上 `/api/*` 即中继（没有服务器也能用）
- Cloudflare Worker：`scripts/relay-worker.js`，Dashboard 新建 Worker 粘贴后绑定自定义域名
- nginx：`deploy/nginx-byerun.conf.example`，把 `/api/` 反代到官方源，前端与接口同源部署

没配置时网页端仍会直连官方源，设置页会明确提示「网页端不支持」。

### 部署到 Cloudflare Pages（推荐，免费无需服务器）

1. Dashboard → Workers & Pages → Create → Pages → Connect to Git，选本仓库
2. 构建设置：Framework preset `None`，Build command `cd app && npm ci && npm run build`，Build output directory `app/dist`
3. 环境变量加 `VITE_OFFICIAL_RELAY_URL=https://<项目名>.pages.dev/api`（绑了自定义域名就填 `https://<域名>/api`）
4. Deploy 完成后访问 `/api/__relay_health` 应返回 `{"ok":true,...}`；回到 App 设置页把「官方源」选中，会显示「经同源中继访问」

`functions/` 必须是仓库根目录，Pages 才会把它当成 Functions 路由；只想用静态托管（GitHub Pages）时它会被忽略，官方源也就仍然不可用。

## 声明

本项目仅供学习研究使用，不得用于任何商业或非法用途。如需体验完整功能，请使用官方应用。

## 致谢

[@msojocs/AutoRun](https://github.com/msojocs/AutoRun)

## 许可

Byerun 基于 [CC BY-NC License, Version 4.0](https://creativecommons.org/licenses/by-nc/4.0/) 发布。
