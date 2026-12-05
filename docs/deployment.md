# 网站部署与数据发布

## 构建

```bash
node scripts/build-site.mjs
```

构建先执行完整性校验，成功后生成 `dist/`。只对外发布这个目录中的文件。学校 Cookie、浏览器配置、采集代码和原始记录不属于部署包。

每次构建依据内容生成版本目录 `data/<version>/`；`dataset.json` 指向当前版本。构建失败时不要发布中间产物。重新构建会替换本地 `dist/`，请使用独立托管环境对外服务。

## Cloudflare Pages：Git 集成

在 Cloudflare Pages 创建项目并连接本仓库，使用：

| 设置 | 值 |
| --- | --- |
| 生产分支 | `main`（或你选择的部署分支） |
| 框架预设 | None |
| 根目录 | 仓库根目录 |
| 构建命令 | `node scripts/build-site.mjs` |
| 输出目录 | `dist` |
| Node.js 环境变量 | `NODE_VERSION=22` |

首次保存后检查构建日志。后续推送到绑定分支会触发新部署；只有 Pages 的构建和发布都成功，网站才会变化。GitHub CI 负责验证和提供可下载的静态产物，本项目的 CI 不会直接发布网站。

### Cloudflare Pages Functions + D1 观测

仓库根目录的 `functions/` 会随 Pages 部署自动发布为 Functions。前台事件写入 D1，管理页面通过同源的 `/api/analytics/summary` 读取汇总；本地 Node 预览不提供观测页面或这些接口。

1. 在 Cloudflare 控制台的 **Workers & Pages → D1** 创建数据库，例如 `roomgap-analytics`，记下数据库名称和 ID。
2. 使用 Wrangler 将表结构执行到生产数据库（首次执行一次即可）：

   ```bash
   npx wrangler d1 execute roomgap-analytics --remote --file=migrations/0001_analytics.sql
   ```

   也可以在 D1 控制台的 SQL 栏执行迁移文件。不要把本地测试数据库当成生产数据库。
3. 打开 Pages 项目 **Settings → Functions → D1 database bindings**，新增绑定：变量名填 `DB`，数据库选择刚创建的 `roomgap-analytics`。Production 和 Preview 环境分别确认绑定，避免预览部署误写生产库。
4. 打开 Pages 项目 **Settings → Environment variables**，在 Production 环境新增以下变量（标注 Secret 的请保存为加密值）：

   | 变量 | 用途 |
   | --- | --- |
   | `OIDC_ISSUER` | Pocket ID 的 OIDC Issuer，例如 `https://id.example.com`，末尾不需要 `/` |
   | `OIDC_CLIENT_ID` | Pocket ID 中为管理台创建的 OIDC 客户端 ID |
   | `OIDC_CLIENT_SECRET` | OIDC 客户端密钥，保存为 Secret |
   | `ADMIN_SESSION_SECRET` | 管理会话签名密钥，保存为 Secret。可用 `openssl rand -base64 48` 生成 |
   | `ADMIN_OIDC_SUBJECTS` | 允许登录的管理员 Pocket ID 用户 UUID，多个用英文逗号分隔 |
   | `ROOMGAP_AUTH_TOKEN` | Cloudflare Function 调用采集机 `/status`、`/trigger` 的 Bearer Token |

   另新增普通变量 `ROOMGAP_AUTH_URL`，值为认证服务的 HTTPS 根地址，例如 `https://roomgap-auth.example.com`，末尾不需要 `/`。OIDC 客户端的回调地址应设为 `https://<你的域名>/api/admin/auth/callback`，并启用 Authorization Code + PKCE。不要把任何密钥写入仓库、构建变量、前端代码或 URL。

   登录只接受 Pocket ID 通行密钥。登录成功后，服务端会签发经 HMAC 签名的 HttpOnly 会话 Cookie，有效期 15 天，并与登录时的 User-Agent 绑定。退出管理台会清除 Cookie，并跳转到 Pocket ID 的结束会话地址。浏览器不使用 `localStorage` 或 `sessionStorage` 保存任何管理凭据。
5. 保存设置并重新部署一次。部署完成后访问线上 `/admin.html`，点击“使用 Passkey 登录”，通过 Pocket ID 验证后应能看到统计数据与“教务数据更新”控制区。前台 `/api/analytics/events` 返回 `204` 才表示事件已被接受；未配置 D1 时会返回 `503`，不会在本地磁盘留下统计文件。

修改 Functions 或迁移文件后，都要重新部署 Pages；新增 D1 迁移请使用递增文件名，并在生产数据库执行后再发布依赖该表的代码。D1 绑定和 Secret 属于 Cloudflare 项目设置，不需要写入 `wrangler.toml`。

## 其他 HTTPS 静态托管

整体上传 `dist/` 内的网页、脚本、`dataset.json` 和 `data/`。支持根路径和子目录，无需 SPA 路由重写。`.mjs` 须作为 JavaScript 提供。

HTML、脚本、样式和 `dataset.json` 使用 `Cache-Control: no-cache`；版本目录 `/data/*` 可使用长期缓存。生成的 `_headers` 适用于支持该格式的托管平台，其他平台请配置等价规则。

优先使用平台的原子部署。手工上传时先上传新数据版本目录及网页文件，最后上传 `dataset.json`；保留旧版本数据供已打开的网页使用。HTTPS 或 localhost 可直接使用浏览器摘要 API，项目也提供普通局域网 HTTP 的摘要校验回退。

## 采集机的数据如何发布

`./run-collect.sh` 默认只采集并校验；设置 `ROOMGAP_GIT_PUSH=1` 才会自动提交数据和推送 GitHub，见下面的自动发布配置。它不会直接上传托管平台。成功后，先确认日志末尾有 `SUCCESS` 和 `"verified":true`。

如果 Linux 本身是完整 Git checkout，可以在确认没有采集进程后执行：

```bash
node verify-dataset.mjs
git status --short
git add data/semester data/dataset
git diff --cached --stat
git commit -m "Update verified classroom snapshot"
git push origin main
```

如果 Linux 采用文件复制部署、没有完整 Git checkout，先打包指定数据目录（无登录凭据）。以下使用现有测试机的连接地址和项目路径：

```bash
cd /root/RoomGap
tar -czf /tmp/roomgap-data.tar.gz data/semester data/dataset
```

然后在 **PC 的 RoomGap 仓库目录**执行以下 PowerShell 命令。导入会替换本机相同日期的数据，先确认本机改动已提交或备份：

```powershell
git pull --ff-only
New-Item -ItemType Directory -Force artifacts | Out-Null
scp -P 2222 root@127.0.0.1:/tmp/roomgap-data.tar.gz artifacts/roomgap-data.tar.gz
tar -tzf artifacts/roomgap-data.tar.gz
# 确认包中只有 data/semester/ 与 data/dataset/ 后导入。
tar -xzf artifacts/roomgap-data.tar.gz
node verify-dataset.mjs
node scripts/build-site.mjs
git add data/semester data/dataset
git diff --cached --stat
git commit -m "Update verified classroom snapshot"
git push origin main
```

每条验证命令都必须成功才继续。推送后查看托管平台部署状态；不要把“采集完成”或“Git 推送成功”当成线上发布成功。

## 网站底部的时间

页面显示 `data/dataset/coverage.json` 中的 `lastCapture`，转换为北京时间。它是本包内原始快照中最晚一次内容采集时间；内容未变化的刷新会保留旧 `capturedAt`。最早时间是 `firstCapture`，断点续采可能产生跨度较大的采集区间；本轮完整检查时间查看 `data/semester/manifest.json` 的 `startedAt` / `finishedAt`。

仅重新生成 `dist` 不会改变采集时间。日期未更新时，依次核对采集是否刷新了已有记录、新数据是否提交到部署分支、部署是否成功，以及线上 `dataset.json` 是否指向新版本。

## 可选：Linux 采集后自动推送

这一模式适合独立的维护 checkout。必须满足：完整 Git 仓库、当前分支为 `main`、`origin` 指向你的目标仓库、暂存区为空，运行账号已设置 Git 姓名邮箱及无需交互的推送认证。不要在这个 checkout 中同时暂存开发改动。

```bash
git branch --show-current
git remote -v
git status --short
git config user.name '你的名字'
git config user.email '你的 GitHub 提交邮箱'
git push --dry-run origin main
```

服务器使用仅供该仓库的写入 Deploy Key，不使用账号密码、PAT 或第三方 GitHub 镜像。GitHub 官方支持通过 `ssh.github.com:443` 建立 SSH 连接，适合普通 SSH 22 端口或 HTTPS Git 传输不稳定的网络。参考 [GitHub SSH over 443](https://docs.github.com/en/authentication/troubleshooting-ssh/using-ssh-over-the-https-port) 和 [Deploy Key](https://docs.github.com/en/authentication/connecting-to-github-with-ssh/managing-deploy-keys#deploy-keys)。

在采集机生成仓库专用密钥：

```bash
install -d -m 700 /root/.ssh
ssh-keygen -t ed25519 -f /root/.ssh/roomgap_github_ed25519 -C roomgap-collector
cat /root/.ssh/roomgap_github_ed25519.pub
```

把公钥添加到 GitHub 仓库 **Settings → Deploy keys**，只为该仓库启用写权限。私钥仅保留在采集机。若 `/root/.ssh/config` 不存在，可直接安装模板；已有配置时只合并模板中的 `Host github.com` 段，不要覆盖其他主机配置：

```bash
install -m 600 deploy/github-ssh-config.example /root/.ssh/config
```

首次连接时，对照 GitHub 官方公布的主机指纹确认后保存主机密钥，再切换远端并测试：

```bash
ssh -T git@github.com
git remote set-url origin git@github.com:ethandong16/RoomGap.git
git push --dry-run origin main
```

GitHub 的 SSH 测试成功时仍可能返回非零状态，以终端中的认证成功提示为准。不要关闭主机密钥检查，也不要把令牌放进远程 URL。dry-run 应无需密码询问且成功。示例环境文件已启用推送和有界重试：

```bash
ROOMGAP_GIT_PUSH=1
ROOMGAP_GIT_FETCH_ATTEMPTS=3
ROOMGAP_GIT_FETCH_RETRY_SECONDS=15
ROOMGAP_GIT_PUSH_ATTEMPTS=5
ROOMGAP_GIT_PUSH_RETRY_SECONDS=15
```

cron 直接运行入口即可默认完整刷新，流程是：刷新 → 构建 → 校验 → 仅提交 `data/semester`、`data/dataset` → 推送 `main` → 托管平台自动构建。每次同步远端时，`git fetch` 默认共尝试 3 次，失败后分别等待 15、30 秒；`git push` 默认共尝试 5 次，失败后按 15、30、60、120 秒等待并重试。每次 push 失败后还会尝试同步，最多增加一轮 fetch 重试，因此长期网络故障时整次任务可能持续更久。脚本会在采集前检查仓库、分支、提交身份和暂存区；不会帮你解决认证错误、非快进冲突或绕过分支保护。

推送最终失败时数据和本地提交保留，日志标注 `GitHub 推送` 阶段失败。示例 cron 每 30 分钟执行一次 `ROOMGAP_GIT_PUSH_ONLY=1 ./run-collect.sh`；它只补推 `origin/main..HEAD` 中的提交，不会重新采集。补推日志会在每次运行的开始和结束写入带时区的时间戳与退出码；初始 fetch 失败等错误标注为 `GitHub 补推`。脚本没有接入托管平台部署状态查询，因此 Bark 只确认数据已推送。

如果运营商连 `ssh.github.com:443` 也长期阻断，重试无法解决持续性路由故障。此时应使用你控制的境外 VPS 作为最小权限中继：采集机只把已提交的 Git 仓库推到中继，中继再用独立 Deploy Key 推送 GitHub。不要使用公开加速站、共享代理或来路不明的镜像传输写入凭据。
