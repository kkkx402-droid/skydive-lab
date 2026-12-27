# Skydive 实践

先看懂 OpenAI 的 Skydive（实时操作电脑的 agent），再用低预算做一个同样范式、能干点活的 demo。

![整张画布](docs/canvas-wall.png)

| 在哪 | 是什么 |
|---|---|
| [skydive-canvas/](skydive-canvas/) | 画布源文件，14 块：六层原理、20 种特殊情况、demo 方案 |
| [docs/canvas.pdf](docs/canvas.pdf) | 画布的 PDF，不装工具也能看 |
| [docs/实验记录.md](docs/实验记录.md) | 决定、实测数据、做到哪、还没验证什么 |
| [docs/虚拟机配置.md](docs/虚拟机配置.md) | 虚拟 Mac 用什么装、在别的机器上怎么配 |
| [skills/skydive-gpu-rental/](skills/skydive-gpu-rental/) | 租卡 skill：就近找 5090、下单、装机、自动停机 |
| [setup-vm-login.sh](setup-vm-login.sh) | 让 Claude 能登录本机的实验虚拟机，只跑一次 |

## 在另一台机器上接着画
需要 Node 24。画布工具不用装依赖，克隆下来就能跑：

```bash
git clone https://github.com/kkkx402-droid/skydive-lab.git
git clone --depth 1 https://github.com/cyl19970726/evoLoop.git
node evoLoop/apps/canvas/bin/canvas.mjs open skydive-lab/skydive-canvas --show
```

让 agent 接着改时，先让它读 `evoLoop/apps/canvas/SKILL.md`。改完提交 `skydive-canvas/`，换机器前先 `git pull`。画布自带的历史版本（`.canvas/`）只留在各自的机器上，跨机器的历史看 git。

## 不进仓库的东西
密码、API key、SSH 钥匙、会话钥匙、租卡账本、虚拟机用户名。
