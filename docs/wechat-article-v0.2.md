# JShell v0.2.0 发布｜从 Linux 服务器到交换机、防火墙，一个深色工作台全搞定

![JShell v0.2.0 全协议远程运维工作台](./images/v0.2/00-cover-banner.png)

> **摘要**：开源免费的远程运维工作台 JShell 迎来 v0.2.0：新增 SSH / TELNET / RLOGIN / 串口 Console / RDP 五大协议，内置 9 大网络与安全设备一键模板，补齐 SSH 端口隧道、会话审计日志、协议诊断跟踪与 X/Y/ZMODEM 文件传输；同时保留 Xshell 级终端手感、双栏 SFTP 与 12 大数据库工作台。
>
> **GitHub 开源地址**：`https://github.com/Jerrytan24/jerry_Jshell`

---

## 写在前面：运维人的桌面，能不能只留一个窗口？

很多运维和开发同学的电脑里，几乎都住着同一套「四件套」：Xshell 连 Linux、Xftp 传文件、Navicat 查数据库，再备一个串口工具和远程桌面，时不时还要翻出 Telnet 客户端去连老交换机。窗口越开越多，思路却越切越碎。

JShell 想做的，就是把这些高频动作收进同一个纯深色窗口。**v0.2.0 已经发布**：除了继续打磨 SSH 终端、SFTP 与数据库工作台，这一次把「网络与安全设备运维」整块补了回来。

| 5 大远程协议 | 9 大设备模板 | 3 种 SSH 隧道 | 12 大数据库 |
| :---: | :---: | :---: | :---: |
| SSH / TELNET / RLOGIN / 串口 / RDP | 思科 · 华为 · H3C · 锐捷 · 深信服等 | 本地 -L · 远程 -R · SOCKS5 -D | 主流 / 信创 / 云原生 / Redis |

---

## 01｜新版本：一个窗口，接管五类远程协议

打开新建会话，「连接协议」一栏已经排开五张卡片：**SSH、TELNET、RLOGIN、串口 Console、RDP 远程桌面**。

- **SSH** 负责日常 Linux 服务器与支持 SSH 的网络设备；
- **TELNET** 承接仍在用明文管理的老交换机、路由器与防火墙；
- **RLOGIN** 面向传统 Unix 主机与专用网络设备；
- **串口 Console** 通过原生 N-API 驱动自动枚举 COM 口，USB-RJ45 线一插，就能调试交换机、AC 控制器与 BootROM，波特率、数据位、校验位、流控均可配；
- **RDP** 调用 Windows 原生硬件加速的远程桌面，管理 Windows 服务器不再另装客户端。

左侧主机树用 `SSH / TEL / RLG / COM / RDP` 彩色徽标区分协议，双击即连。以前要装五个软件的事，现在是一套统一的会话体验。

![JShell v0.2.0 新建会话：五大协议与网络设备模板](./images/v0.2/02-protocols-modal.png)
*▲ 图 1：连接协议 5 选 1 + 9 大网络/安全设备模板，选中即自动带好兼容算法、键盘模式与免分页脚本*

---

## 02｜网络与安全设备：把「一步建连」做成模板

连老设备最难的不是敲命令，而是**连不上**：DH Group 1/14、ssh-rsa、aes-cbc 这些旧算法默认被新客户端拒绝，输完用户名还要等半天才弹出提示符。

JShell v0.2.0 内置 **9 大网络与安全设备模板**：思科 Cisco IOS/NX-OS、华为 VRP、新华三 H3C Comware、锐捷 RGOS、Juniper JunOS、飞塔 FortiGate、深信服 AF/AC、山石 StoneOS、Palo Alto PAN-OS。选中模板后，兼容加密套件、Backspace（Ctrl+H）、VT100 功能键、终端类型与免分页脚本（`terminal length 0` / `screen-length 0 temporary` 等）都会自动配好，还支持登录提示符识别与 Expect/Send 登录脚本。

再配合 IP 直连跳过 DNS、5 分钟 DNS 缓存、IPv4 优先与内核级 `TCP_NODELAY`，我们把建连目标定在 100ms 内。截图里这条 Cisco C9500 的 TELNET 会话，从 TCP 建连到自动执行 `terminal length 0` 全程 **68.2ms**；顶部工具栏实时显示建连耗时与按键 RTT，快慢一眼就知道。

![JShell 网络设备 TELNET 会话与协议诊断跟踪](./images/v0.2/05-network-device-telnet.png)
*▲ 图 2：Cisco 核心交换机 TELNET 会话 —— 登录脚本自动完成，关键状态词实时着色，底部为毫秒级协议诊断跟踪*

---

## 03｜会话内功：隧道、审计日志、协议诊断与关键词高亮

连上只是开始，真正天天用的是会话里的细节：

- **SSH 端口隧道**：本地 `-L`、远程 `-R`、动态 SOCKS5 `-D` 三种规则随会话自动拉起，一条 SSH 可同时跑多条隧道。顶部「隧道」浮层实时显示每条规则与活跃连接数，例如把 `127.0.0.1:13306` 映射到内网订单库 `10.20.12.33:3306`，本机开发工具立刻可用。
- **会话审计日志**：点一下工具栏的日志按钮，即可录制去 ANSI、带毫秒时间戳的会话日志，保存目录与文件名模板可自定义。
- **协议诊断跟踪**：TCP 握手、SSH KEX 协商、TELNET IAC、登录脚本触发、隧道与 Modem 事件，每一阶段都有毫秒级耗时拆解，连不上时不用再盲猜。
- **关键词突出显示**：内置「网络/安全」与「Linux 运维」两套规则，对 UP/DOWN、DENY/DROP、ERROR、IP 与接口名实时着色，且不破坏终端原生 ANSI 颜色；另有 5 套配色方案可选。

![JShell SSH 隧道规则配置](./images/v0.2/03-ssh-tunnels-modal.png)
*▲ 图 3：SSH 隧道规则 —— 本地/远程/SOCKS5 三类转发一次配好，随会话自动启动*

![JShell SSH 终端运行态：隧道浮层、审计日志与协议诊断](./images/v0.2/04-ssh-ops-terminal.png)
*▲ 图 4：SSH 会话工作台 —— 审计日志录制中、隧道活跃连接浮层与底部协议诊断抽屉同屏呈现*

---

## 04｜X/Y/ZMODEM：给老设备留一条传文件的路

交换机刷固件、堡垒机没开 SFTP、AC 升级包只能走 Console——这些场景里，文件传输协议比 SSH 更管用。

JShell 内置纯 TypeScript 编写的 **XMODEM-128/1K、YMODEM 与 ZMODEM** 收发引擎，会自动探测远端的 `rz`/`sz` 请求，弹窗确认后即可收发，实时显示文件名、字节进度并支持随时取消。老设备刷机，不用再满世界找串口传输小工具。

![JShell X/Y/ZMODEM 文件传输](./images/v0.2/06-zmodem-transfer.png)
*▲ 图 5：ZMODEM 发送固件包 —— 顶部进度提示 + X/Y/ZMODEM 六种收发模式一步直达*

---

以上是 v0.2.0 的新东西。如果你是第一次认识 JShell，下面这段是它的「基本盘」。

## 05｜三合一基本盘：终端、文件、数据库，一个都不少

**① Xshell 级终端手感**

WebGL2 GPU 渲染 + 内核 `TCP_NODELAY` + 交互回显 0ms 直通，实测本地回显延迟 **p50 < 1ms**；`Tab` 文件名补全全局防焦点逃逸；多跳跳板机、HTTP/HTTPS/SOCKS4/SOCKS5 代理、老旧设备加密算法自动回退全部保留。启动后的工作台把主机、数据库与最近连接都摆在首页，一眼进入状态。

![JShell 工作台主页](./images/v0.2/01-home-workbench.png)
*▲ 图 6：JShell v0.2.0 工作台主页 —— 左侧按分组管理主机与数据库，协议徽标一目了然*

**② Xftp 级文件传输**

同一个标签页一键切换「终端 / 分屏联动 / 双栏 SFTP」，终端历史不丢。双栏模式下，左侧 Windows 多盘符、右侧远程服务器，拖拽上传、双击文本在线编辑（`Ctrl+S` 保存）、可视化 `chmod`；独立 SFTP 通道 + 2 MiB 并发分块，后台上传大包不阻塞目录浏览，暂停/恢复/取消一应俱全。

![JShell 双栏 SFTP 文件传输与队列](./images/v0.2/07-sftp-dual-pane.png)
*▲ 图 7：双栏 SFTP —— 本地/远程双向管理，底部传输队列实时显示进度与速率*

**③ Navicat 级数据库工作台**

一个侧边栏覆盖 **12 大主流、国产与云原生数据库**：MySQL / MariaDB、PostgreSQL、Oracle、SQL Server、IBM DB2、Amazon Aurora、OceanBase、腾讯云 TDSQL、达梦 DM8/DM7、人大金仓 KingbaseES 与 Redis。全部纯 JS 驱动，Oracle、DB2、达梦等**免装本地客户端**；数据库还能直接复用已保存的 SSH 主机做隧道，内网库一键直连。对象树、表数据分页/筛选/行内编辑/批量保存、表结构 DDL、SQL 控制台与 Redis 多 DB 可视化，都在同一个深色界面里完成。

![JShell 数据库工作台表格 CRUD](./images/04-db-navicat-crud.png)
*▲ 图 8：数据库工作台 —— 对象树、数据网格 CRUD、条件筛选与 SQL 控制台同屏*

![JShell 12 大数据库引擎选择](./images/05-db-engines-modal.png)
*▲ 图 9：12 大数据库引擎全家桶，全部支持一键复用 SSH 隧道*

---

## 06｜安全与更新：装上就能长期用

所有 SSH 密码、私钥口令、数据库密码与隧道凭证均通过 Electron `safeStorage`（Windows DPAPI）加密落盘，导出 JSON 配置时自动脱敏；Windows `.msi` 安装包支持自定义安装路径，客户端启动后自动检测 GitHub Release 新版本，一键下载并拉起升级。项目基于 **MIT 协议开源**，个人与团队均可免费使用。

---

## 写在最后

从 v0.1.0 到 v0.2.0，JShell 没有盲目堆按钮，而是围绕「**干净、跟手、一体化**」继续补齐真实运维现场的缺口：老设备的握手、会话里的隧道与审计、没有 SFTP 时的文件通道。

如果你也厌倦了在四五个窗口之间来回切换，不妨下载 JShell 试一试。觉得好用，欢迎到 GitHub 点个 Star，或把这篇推文转给同样被「运维四件套」支配的同事。

**GitHub**：https://github.com/Jerrytan24/jerry_Jshell  
**下载**：前往 GitHub Releases 获取最新 `JShell-0.2.0-win-x64.msi`

> AI生成
