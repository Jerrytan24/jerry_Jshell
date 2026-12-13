# 告别“运维四件套”来回切换！我打造了一款集成 Xshell + Xftp + Navicat（支持12大数据库）的纯深色神器 JShell

![JShell 运维工作台封面](./images/00-cover-banner.png)

> **备选爆款标题**  
> - **标题 A（痛点对比 · 推荐）**：告别“运维四件套”来回切换！我打造了一款集成 Xshell + Xftp + Navicat 的纯深色全能神器 JShell  
> - **标题 B（硬核数据）**：实测 0.61ms 亚毫秒响应！基于 electerm 重构，一款免费开源集成 SSH + SFTP + 12 大数据库的终端神器  
> - **标题 C（信创开发）**：开源免费！一款免装驱动直连达梦、人大金仓、OceanBase 等 12 大数据库的 Xshell + Navicat 一体化工作台  
>
> **推荐摘要**：基于开源 electerm 成熟内核深度重构，集成 Xshell 级亚毫秒 SSH 终端、Xftp 级双栏并发 SFTP 与 Navicat 级 12 大主流/国产数据库工作台，支持 Windows MSI 安装与 GitHub Release 自动同步更新。  
> **GitHub 开源地址**：`https://github.com/Jerrytan24/jerry_Jshell`

---

## 写在前面：被“运维四件套”支配的日常

如果你是一名后端开发、架构师或者运维工程师，每天打开电脑后的第一件事，大概率是依次启动电脑里的“**经典运维四件套**”：

1. 连 Linux 服务器敲命令，开 **Xshell**；
2. 传日志、发 Jar 包、改配置，再开 **Xftp**；
3. 查 MySQL、PostgreSQL、Oracle、达梦、人大金仓，开 **Navicat** 或 **DBeaver**；
4. 看线上缓存键和过期时间，还得再开一个 **Redis 客户端**。

工具越装越多，痛点也越来越明显：**窗口切来切去心智割裂、商业软件版权受限且动辄弹出付费提醒、界面停留在十年前的陈旧配色**；更让人头疼的是，如今越来越多项目涉及**达梦 DM8、人大金仓、OceanBase、TDSQL、IBM DB2** 等企业级或国产信创数据库，动辄要装几十兆的 C++ 驱动、配半天环境变量，换台电脑又得从头折腾一遍。

---

## 01｜为什么我要基于 electerm 重造 JShell？

其实开源界早有口碑极佳的 **electerm**（MIT 开源协议）。它在 SSH2 加密算法协商、老旧网络设备算法自动回退、多跳跳板机与独立通道 SFTP 传输上久经实战考验。

但 electerm 为了追求“大而全”，将串口、Telnet、RDP、VNC、Spice、AI 助手等大量模块全部塞进了同一个壳子里，对于日常只聚焦「**远程命令行 + 文件传输 + 数据库管理**」的工程师来说显得过于臃肿。

于是我决定走一条「**汲取成熟内核 + 极致做减法 + 深度补强数据库**」的二开路线：

- **只保留最精华的底层能力**：完整继承 electerm 久经考验的 SSH / SFTP 协议与加密实践，彻底砍掉一切无关冗余模块；
- **重构极简纯深色界面**：基于 `Electron + React 19 + TypeScript`，以低饱和度深灰蓝（`#0d1117` 主画布、`#11161f` 边栏、`1px` 极细分割线与冷静科技蓝高亮）打造零广告、零弹窗的一体化工作台；
- **无缝融合 Navicat 级数据库**：SSH 标签与数据库标签同屏并行，左侧一键切换「主机 SSH」与「数据库」，更可一键复用已保存的 SSH 主机作为数据库内网隧道！

![图 1：JShell 极简深色远程运维工作台主页](./images/01-home-workbench.png)
*▲ 图 1：JShell 极简深色主页 —— 左侧双视图目录树、SSH 快速直连、最近访问主机与国产数据库卡片一览*

---

## 02｜死磕手感：把 Electron 终端做到 Xshell 级毫秒响应

很多老运维之所以死守原生 Xshell，核心就两个字：**跟手**。在远程虚机里敲一句 `cd test` 再顺手按一下 `Tab` 补全，只要屏幕显示慢半拍或者焦点跑偏，手感瞬间崩盘。

为了彻底撕掉“Electron 终端发飘、反应慢”的标签，JShell 对 SSH 全链路进行了 **4 层硬核调优**：

1. **内核级 `TCP_NODELAY` + 零定时直通管线**  
   在 TCP 握手建连阶段即由底层 Socket 强制开启 `noDelay: true` 禁用 Nagle 攒包；更关键的是，我们彻底移除了交互路径上常见的 `setTimeout` 合并（在 Windows 上它会触发 15.6ms 系统时钟抖动！）。所有 `≤ 8KB` 的交互回显全部走 **0ms 同步直发通道**；当遇到 `cat` 大日志或 `find /` 刷屏时才自动切换 `setImmediate` 突发合并与 256KB 水位流控，即使高速刷屏，按下 `Ctrl+C` 依然瞬时打断。
2. **WebGL2 GPU 硬件加速渲染**  
   引入 `@xterm/addon-webgl` 与 `Unicode11` 插件，将字形图集直接交由 GPU 绘制，彻底告别高分屏下的 DOM 重绘掉帧；同时在设置中保留「WebGL2 GPU / DOM 轻量兼容」一键切换，老旧核显或虚拟机环境同样稳如泰山。
3. **全局防逃逸 `Tab` 补全与焦点锁定**  
   双层捕获 `Tab` 按键并完美兼容 Windows 中文输入法，将顶部工具栏与标题栏按钮全面移出 Tab 焦点链（`tabIndex=-1`）。无论你刚切完标签还是点完工具栏，敲下 `Tab` 永远稳稳送出 `0x09` 完成文件名补全。
4. **顶部实时 RTT 监控 + 企业级网络兼容**  
   工具栏直接显示实测按键回显延迟（`ms`），同时完整支持多跳跳板机（ProxyJump）、HTTP/HTTPS/SOCKS4/SOCKS5 代理，以及连接老旧 CentOS 6 / 交换机时的加密算法自动回退。

![图 2：SSH 终端与远程 SFTP 分屏联动](./images/02-ssh-sftp-split.png)
*▲ 图 2：SSH 终端 + 远程 SFTP 分屏联动 —— 顶部一键切换「终端 / 分屏联动 / 双栏 SFTP」，进程与历史输出零中断*

| 体验指标 | 传统 Electron 终端 | JShell 深度优化后 |
| :--- | :--- | :--- |
| 本地 SSH 按键回显 | 16 ~ 45ms（肉眼发飘） | **`p50 = 0.61ms / p95 = 0.87ms`** |
| `Tab` 文件名补全 | 常被浏览器焦点劫持 | **100% 锁定送出 `0x09`** |
| 大日志刷屏打断 | 渲染阻塞、`Ctrl+C` 卡死 | **256KB 水位流控、瞬时打断** |

---

## 03｜Xshell + Xftp 深度合体：双栏高速传输不卡浏览

连上一台服务器后，你再也不用为了传个文件另开一个 Xftp、重新输一遍密码登录。切到顶部的「**双栏 SFTP**」模式，JShell 即刻变身经典 Xftp：左侧本地计算机原生支持 `C:\ / D:\` 多盘符切换，右侧远程服务器实时浏览，支持拖拽上传、**双击远程文本文件在线编辑（`Ctrl+S` 直存）**以及可视化勾选修改 `chmod` 权限。

底层传输引擎汲取了 electerm 的**独立 SFTP 通道 + 2 MiB 并发分块滑动窗口**：每次传输都会复用现有 SSH 隧道单独开辟 SFTP 通道，哪怕底部传输队列正在以 **84+ MB/s** 高速上传几百兆的发布包，切目录、看日志依然丝滑零卡顿！

![图 3：双栏 SFTP 文件管理与并发传输队列](./images/03-sftp-dual-pane.png)
*▲ 图 3：Xftp 经典双栏 SFTP 模式 —— 左侧 Windows 本地盘符 + 右侧远程目录 + 底部实时速率并发传输队列*

---

## 04｜Navicat 级数据库工作台：12 大主流与国产库全免驱直连

点击左侧边栏顶部的「**数据库**」页签，JShell 立刻变身为纯深色极简版 Navicat！更难得的是，**全部 12 款数据库均采用纯 JS 驱动**——免装 Oracle Instant Client、免装 IBM clidriver、免 C++ 原生编译，安装完毕开箱即连：

- **主流开源关系型**：MySQL、MariaDB、PostgreSQL
- **企业级商用数据库**：Oracle（Thin 模式）、Microsoft SQL Server、IBM DB2（纯 JS DRDA 协议）
- **云原生与分布式**：Amazon Aurora（MySQL / PG）、OceanBase（MySQL / Oracle 租户，原生支持 `用户@租户#集群`）、腾讯云 TDSQL（MySQL / PG）
- **国产信创数据库**：**达梦 DM8 / DM7**（官方纯 JS `dmdb`）、**人大金仓 KingbaseES V8/V9**（兼容 PG 与 Oracle 双模式目录）
- **内存缓存数据库**：**Redis**（`db0~db15` 键数总览、非阻塞 `SCAN` 扫描、`String / Hash / List / Set / ZSet` 可视化增删改、TTL 调整与 JSON 一键美化）

![图 4：12 大主流与国产信创数据库引擎选择弹窗](./images/05-db-engines-modal.png)
*▲ 图 4：12 大主流/国产/云原生数据库全免驱直连面板 —— 顶部支持一键切至「SSH 隧道」复用已有跳板机穿透内网*

在日常高频功能上，完整复刻了大家最顺手的 Navicat 交互体验：

- **物理/逻辑对象树一目了然**：左侧清晰呈现 `数据库 / Schema → 表（Tables）/ 视图（Views）`，支持新建库/模式、表注释与行数估算、清空与删表；
- **表数据网格完整 CRUD**：分页、表头排序、`WHERE` 条件筛选、**双击任意单元格行内修改（脏数据琥珀色高亮 + 一键批量保存或撤销）**、新增行表单、勾选批量删除与 CSV 导出；
- **表结构与 DDL 视图**：清晰展示字段类型、主键钥匙图标、自增、默认值、注释、索引详情以及完整建表 DDL 一键复制；
- **SQL / Redis 远程控制台**：支持 `Ctrl+Enter` 执行选中或全文语句、历史查询回溯与结果 JSON 导出；
- **杀手锏——一键复用 SSH 隧道穿透内网**：生产库不开放公网端口？直接在新建数据库连接弹窗的「SSH 隧道」页下拉勾选已保存的 SSH 跳板机即可秒通内网，彻底告别手敲 `ssh -L`！

![图 5：Navicat 级数据库对象树与表数据网格 CRUD](./images/04-db-navicat-crud.png)
*▲ 图 5：Navicat 级数据库工作台 —— 左侧 SSH/DB 同屏多标签并行、物理逻辑对象树、右侧表数据分页检索与行内 CRUD*

---

## 05｜企业级安全存储 + GitHub Release 自动同步更新

面向真实生产环境，安全与长期维护同样不留短板：

- **系统级凭证加密（Windows DPAPI）**：所有 SSH 密码、私钥口令、数据库密码与隧道凭证均通过 Electron `safeStorage` 加密落盘；导出 JSON 配置备份时自动脱敏清空明文密钥，团队共享主机列表毫无泄密顾虑。
- **Windows `.msi` 安装包 + GitHub 自动同步更新**：项目提供标准 Windows `.msi` 安装包与 GitHub Actions 自动发版流。客户端启动后会自动静默监测 GitHub Releases 新版本（也可点击左下角版本号随时手动检测）；一旦识别到新版本，立即弹窗展示 Release Notes、流式下载最新 `.msi` 并一键拉起升级向导，真正做到“装一次，持续进化”。

![图 6：GitHub Release 自动检测与 Windows MSI 一键升级](./images/06-github-updater.png)
*▲ 图 6：GitHub Release 自动更新闭环 —— 识别到新版本后自动匹配 Windows .msi 安装包，流式下载并一键拉起安装*

---

## 06｜极速上手与高频快捷键

```bash
# 1. 克隆源码并本地运行
git clone https://github.com/Jerrytan24/jerry_Jshell.git
cd jerry_Jshell && npm install && npm run dev

# 2. 一键打包 Windows .msi 安装包
npm run dist:msi
```

- `Ctrl + T`：新建快速连接 · `Ctrl + B`：折叠 / 展开左侧边栏 · `Ctrl + Shift + F`：终端关键词搜索 · `Ctrl + Enter`：执行 SQL / Redis 指令 · `Ctrl + W`：关闭当前会话标签

---

## 写在最后：开源免费，欢迎 Star 与共建

**JShell** 基于 **MIT License** 完整开源，永久免费、无广告、无弹窗：

- **GitHub 源码与发布页**：`https://github.com/Jerrytan24/jerry_Jshell`

如果你也受够了在四五个远程工具之间反复横跳，不妨下载体验这款专为工程师打造的纯深色一体化工作台 **JShell**！觉得有帮助的话，顺手点个 **「赞」** 和 **「在看」**，转发给身边同样被多软件切换折磨的开发与运维伙伴！也欢迎在评论区告诉我：**你最希望 JShell 下一个版本支持什么功能？**
