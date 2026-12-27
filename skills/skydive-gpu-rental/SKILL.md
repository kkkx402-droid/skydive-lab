---
name: skydive-gpu-rental
description: 为 Skydive demo 租一张离这台 Mac 近的 RTX 5090，装好 ninfer 和 FlashCUA，到点自动停机。用于找卡、下单、装机、查状态、停机和销毁。
---

# 租一张 5090 跑 Skydive demo

改自一个自用的 AutoDL 租卡 skill。留下的规矩：没批准就不付钱、一次只租一台、价格封顶、结果不明时不重复下单、到点自动停机。换掉的是平台：AutoDL 离这台 Mac 一个来回 350–400 毫秒，所以这里用 Vast.ai，并且下单前必须量延迟。

需要 Node 22 以上。下面的 `rent` 指 `node scripts/rent.mjs`。计划文件从 `assets/plan.example.json` 复制一份再改，账本会存在计划文件旁边。

## 只有用户能做的
1. 注册 Vast.ai、充值，不要打开自动充值。余额就是最后一道花费上限。
2. 建一把 API key，存进 `~/.config/vastai/vast_api_key`。key 不进对话、不进日志、不进计划文件。

## 步骤
1. `rent search PLAN.json`：免费，不用登录。`near` 是量过且够近的，`tooFarOrNotMeasured` 不能租。
2. 把地点、每小时价格、小时数、最多花多少告诉用户，等一句明确的同意。同意之后才把 `approved` 写成 `{"byUser": true, "offerId": 那台的编号}`。换一台、加时、涨价都要重新问。
3. `rent create PLAN.json`：下单前会重新核对价格、内存、延迟和余额。
4. `rent status PLAN.json`：直到 `state` 是 `running`，并给出 `ssh` 和 `live`。`willNotStart` 为真就是起不来了，告诉用户，问要不要销毁换一台。
5. `rent ssh-key PLAN.json ~/.ssh/xxx.pub`：只放公钥，专门为这件事新建一对。
6. 把 `scripts/setup_remote.sh` 传上去，依次跑 `check`、`install`、`start`、`selftest`。`check` 不过就停下，别硬装。
7. 会话钥匙在远端 `/root/skydive/FlashCUA/live/.run/key`。Mac 端设 `LIVE_KEY`，用 `--relay` 连 `live` 给的地址。
8. 用完先 `rent stop`。停机后硬盘还在收费。`rent destroy PLAN.json 编号` 会永久删掉数据，先说清楚删什么，再等用户同意。

## 不能破的规矩
- `phase` 是 `unclear`：不要再下单，跑 `status` 按名字找回那台。
- 账本里有机器、账号里却没有：先请用户看一眼 Vast 后台，确认没有机器了才删账本文件。
- 自动停机跑在租来的机器里，用那台机器自带的 key，Mac 关机也有效；重启不会延长时间。它只停机，不删数据。要加时，先得到同意，再改远端 `/root/deadline`。
- 只停、只删账本里的那一台。

## 还没验证的
见 `references/facts.md`。
