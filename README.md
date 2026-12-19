<div align="center">

<img src="build/icon.png" width="88" height="88" alt="JShell Logo" />

# JShell

**集 Xshell 终端 · Xftp 双栏传输 · Navicat 12大数据库管理 于一体的新一代纯深色远程运维工作台**

[![License: MIT](https://img.shields.io/badge/License-MIT-3b82f6.svg)](LICENSE)
[![Electron](https://img.shields.io/badge/Electron-35-47848f.svg)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-19-61dafb.svg)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178c6.svg)](https://www.typescriptlang.org/)
[![Release](https://img.shields.io/github/v/release/Jerrytan24/jerry_Jshell?color=22c55e&label=GitHub%20Release)](https://github.com/Jerrytan24/jerry_Jshell/releases)

*核心 SSH / SFTP 协议内核汲取自优秀开源项目 [electerm](https://github.com/electerm/electerm)（MIT License），重构打造极致干净、毫秒级响应的一体化桌面客户端*

</div>

---

## 为什么做 JShell？

日常研发与运维常常需要同时打开 **Xshell + Xftp + Navicat + Redis Desktop Manager**：窗口切换繁琐、商业软件授权受限、国产数据库驱动配置复杂、老旧工具界面割裂。

**JShell** 围绕「**干净、整洁、极速、一体化**」原则打造：
- **一个纯深色专业窗口**，同时驾驭 **SSH 终端、SFTP 双栏文件传输、12 大主流/国产/云原生数据库**；
- **全链路纯 JS 驱动架构**，Oracle / 达梦 DM8 / SQL Server / IBM DB2 均**免装本地客户端、免 C++ 原生编译**；
- **Xshell 级亚毫秒终端管线**，WebGL GPU 加速 + 内核级 `TCP_NODELAY` + 零定时直通，实测本地回显延迟 **p50 < 1ms**；
- **内置 GitHub Release 自动同步更新**，识别新版本一键下载 `.msi` 安装包并拉起升级。

---

## 核心特性一览

### 1. 全协议低延迟终端与网络/安全设备管理（完整对标 Xshell）
- **五大远程协议全覆盖**：原生支持 **SSH**、**TELNET（RFC 854/1073/1091）**、**RLOGIN（RFC 1282）**、**串口 Console（RS-232 / USB-RJ45，原生 N-API 驱动自动枚举 COM 口）** 与 **RDP 远程桌面（Windows 原生硬件加速 `mstsc`）**。
- **网络与安全设备 `< 100ms` 一步建连优化**：内置 **思科 Cisco IOS、华为 VRP、新华三 H3C Comware、锐捷 RGOS、Juniper JunOS、飞塔 FortiGate、深信服 AF/AC、山石 StoneOS、Palo Alto** 一键设备模板；通过 IP 直连零 DNS 阻塞 + 5 分钟 DNS 缓存 + IPv4 优先 + 一步兼容加密算法包，消除老旧设备握手重试与 Windows IPv6 回退延迟。
- **Xshell 级完整会话属性**：
  - **SSH 安全性与端口隧道**：自定义 KEX/Cipher/HMAC/HostKey 与压缩，支持 **本地转发 (`-L`)、远程转发 (`-R`)、动态 SOCKS5 (`-D`)** 及实时连接数监控；
  - **登录提示符与 Expect/Send 登录脚本**：支持自定义用户名/密码/提权正则提示，一键导入免分页脚本（`terminal length 0` / `screen-length 0 temporary`）；
  - **键盘/VT 模式与关键词突出显示**：Backspace（`ASCII 127` / `Ctrl+H`）、Delete、VT100+ 功能键、5 套配色方案，以及 ANSI 安全的网络/安全运维关键词实时着色（`UP/DOWN`、`DENY/DROP/ERROR`、IP、接口名）；
  - **日志记录、协议跟踪与响铃**：一键录制/停止带毫秒时间戳的去 ANSI 会话审计日志、实时协议诊断跟踪抽屉与视觉/音频响铃；
  - **X/YMODEM & ZMODEM (`rz`/`sz`)**：内置纯 TypeScript XMODEM-128/1K、YMODEM 与 ZMODEM 收发引擎及自动探测，支持交换机 BootROM 刷机与无 SFTP 堡垒机传文件。
- **毫秒级交互响应与 GPU 加速**：内核直启 `TCP_NODELAY` + 0ms 交互输出直通 + WebGL2 GPU 加速 + 全局锁定 `Tab` 文件名补全，实测本地回显延迟 **p50 < 1ms**，工具栏实时展示 **建连耗时与按键 RTT（ms）**。

### 2. 一体化高速 SFTP 文件传输（对标 Xftp）
- **单标签三模式无缝切换**（保留终端历史不丢失）：
  - **纯终端模式**：专注命令行操作；
  - **分屏联动模式**：上方 SSH 终端 + 下方可拖拽高度 SFTP 面板，支持 OSC 7 目录跟随与系统文件直接拖入上传；
  - **双栏 SFTP 模式**：经典 Xftp 风格「左侧本地计算机（支持 Windows 多盘符切换）+ 右侧远程服务器」双向管理。
- **独立通道 2 MiB 并发分块引擎**：每次传输单独开启 SFTP 通道，大文件上传下载绝不阻塞目录浏览；支持文件与文件夹递归传输、暂停 / 恢复 / 取消、实时速率与进度队列。
- **完整远程文件操作**：双击文本文件**在线编辑**（`Ctrl+S` 保存）、可视化 POSIX **权限修改（`chmod`）**、新建目录/文件、重命名与安全递归删除。

### 3. Navicat 风格 12 大数据库工作台
复用 JShell 已有 SSH2 内核，全部数据库均支持**一键复用已保存 SSH 主机开启 SSH 隧道直连内网库**！

| 分类 | 数据库引擎 | 默认端口 | 底层驱动 / 协议特点 |
| :--- | :--- | :---: | :--- |
| **主流关系型** | **MySQL** / **MariaDB** | `3306` | `mysql2` 纯 JS，支持物理库容量、表/视图、DDL、多语句执行 |
| **主流关系型** | **PostgreSQL** | `5432` | `pg` 纯 JS，单连接动态切多库、Schema 分层、主键与索引解析 |
| **企业级商用** | **Oracle** | `1521` | `oracledb` 纯 JS **Thin 模式**，免装 Instant Client，兼容 11g/12c+ |
| **企业级商用** | **Microsoft SQL Server** | `1433` | `mssql`（`tedious` TDS 纯 JS），支持多库切换与 Azure SQL |
| **企业级商用** | **IBM DB2** | `50000` | `@justybase/db2` 纯 JS DRDA 协议，免装 IBM `clidriver` |
| **云原生/分布式** | **Amazon Aurora** | `3306` / `5432` | 支持 MySQL / PostgreSQL 兼容版切换，默认启用 TLS |
| **云原生/分布式** | **OceanBase** | `2881` / `2883` | 支持 MySQL / Oracle 租户模式，支持 `用户@租户#集群` 格式 |
| **云原生/分布式** | **腾讯云 TDSQL** | `3306` / `5432` | 支持 TDSQL-MySQL（含代理 15001）与 TDSQL-PG 双引擎 |
| **国产信创** | **达梦 DM8 / DM7** | `5236` | 官方纯 JS 驱动 `dmdb`，支持模式（Schema）管理与 `DBMS_METADATA` DDL |
| **国产信创** | **人大金仓 KingbaseES** | `54321` | 专用适配器，兼容 V8/V9 的 PG 与 Oracle 模式及 `sys_catalog` |
| **内存缓存** | **Redis** | `6379` | `ioredis`，`db0~db15` 键数总览、`SCAN` 检索、5 大类型可视化 CRUD + CLI |

**Navicat 级核心操作体验**：
- **物理/逻辑对象树**：清晰呈现 `数据库 / Schema → 表（Tables）/ 视图（Views）`，支持新建库/模式、清空表（`TRUNCATE`）、删除表（`DROP`）。
- **表数据网格 CRUD**：分页、排序、`WHERE` 条件筛选、**双击单元格行内编辑 + 脏数据高亮 + 批量保存/撤销**、新增行表单、批量删除、一键导出 CSV。
- **结构与 DDL 视图**：字段类型/主键/自增/可空/默认值/注释、索引列表、完整建表 DDL 一键复制。
- **SQL / Redis 命令控制台**：支持 `Ctrl+Enter` 运行选中或全文语句、查询历史回溯与结果 JSON 导出。

### 4. 安全存储与自动同步更新
- **系统级加密存储**：依托 Electron `safeStorage` 对 SSH 密码、私钥口令、数据库密码与隧道凭证加密落盘；JSON 导出自动脱敏。
- **GitHub Release 自动检测与升级**：启动后自动静默检测 [Releases](https://github.com/Jerrytan24/jerry_Jshell/releases) 最新版本，也支持点击侧边栏左下角版本号手动检查；发现新版本后直接流式下载 `.msi` 安装包并一键拉起 Windows 安装向导升级。

---

## 架构概览

```text
jshell/
├── electron/
│   ├── main.ts                  # Electron 主进程与 IPC 注册
│   ├── preload.ts               # 安全上下文桥接 (contextBridge)
│   └── core/
│       ├── ssh-session.ts       # 低延迟 SSH 会话、多跳跳板机与流控
│       ├── ssh-algorithms.ts    # SSH2 加密算法与老旧设备兼容回退
│       ├── proxy-socket.ts      # HTTP/HTTPS/SOCKS4/SOCKS5 代理隧道
│       ├── sftp-service.ts      # SFTP 文件管理与安全流式读写
│       ├── transfer-manager.ts  # 独立通道 2MiB 并发分块传输引擎
│       ├── local-fs.ts          # 跨平台本地文件系统（含 Windows 盘符）
│       ├── workspace-store.ts   # 会话/数据库配置持久化与 safeStorage 加密
│       ├── updater.ts           # GitHub Release 版本检测与 MSI 同步更新
│       └── db/                  # 12 大数据库适配器 + SSH 隧道本地转发
│           ├── db-manager.ts
│           ├── ssh-tunnel.ts
│           ├── mysql-adapter.ts
│           ├── postgres-adapter.ts
│           ├── oracle-adapter.ts
│           ├── mssql-adapter.ts
│           ├── db2-adapter.ts
│           ├── dameng-adapter.ts
│           ├── kingbase-adapter.ts
│           └── redis-adapter.ts
├── src/
│   ├── shared/types.ts          # 前后端共享 TypeScript 契约
│   └── renderer/                # React 19 + Vite 纯深色工作台 UI
├── scripts/                     # 编译、开发启动与图标生成脚本
├── tests/core.test.mjs          # SSH/SFTP/存储/更新器端到端自动化测试
└── .github/workflows/release.yml# 打 Tag 自动构建发布 Windows MSI 流水线
```

---

## 快速安装与开发

### 直接安装（Windows）
前往 [GitHub Releases](https://github.com/Jerrytan24/jerry_Jshell/releases) 下载最新的 **`JShell-x.x.x-win-x64.msi`** 安装包，双击运行安装向导，支持自由选择安装范围（当前用户 / 所有用户）与**自定义安装路径**（后续新版本可在软件左下角直接自动同步更新）。

### 从源码运行与打包

环境要求：**Node.js >= 20**（推荐 22+）

```bash
# 1. 克隆仓库
git clone https://github.com/Jerrytan24/jerry_Jshell.git
cd jerry_Jshell

# 2. 安装依赖
npm install

# 3. 开发模式启动（Vite 热更新 + Electron）
npm run dev

# 4. 构建并启动桌面端
npm start

# 5. 类型检查与端到端自动化测试
npm run typecheck
npm test

# 6. 打包 Windows MSI 安装包（输出至 release/ 目录）
npm run dist:msi
```

### 发布新版本（触发客户端自动同步更新）
1. 在 `package.json` 中递增 `version`（例如 `0.2.0`）；
2. 提交代码并推送版本标签：
   ```bash
   git tag v0.2.0
   git push origin main --tags
   ```
3. GitHub Actions（`.github/workflows/release.yml`）将自动编译 Windows `.msi` 并发布至 GitHub Releases；所有已安装旧版的 JShell 客户端启动或点击左下角版本号时，即可自动识别并一键同步更新。

---

## 常用快捷键

| 快捷键 | 作用域 | 功能 |
| :--- | :--- | :--- |
| `Tab` | SSH 终端 | 远端 Shell 命令与文件名补全（全局防焦点逃逸） |
| `Ctrl + Shift + F` | SSH 终端 | 打开终端内容搜索栏 |
| `Ctrl + Shift + C / V` | SSH 终端 | 复制选中文本 / 粘贴剪贴板 |
| `右键` | SSH 终端 | 有选中时自动复制，无选中时直接粘贴（Xshell 习惯） |
| `Ctrl + S` | SFTP 在线编辑器 | 保存远程文本文件到服务器 |
| `Ctrl + Enter` | SQL / Redis 控制台 | 执行选中语句（无选中则执行全文） |

---

## 致谢与开源协议

本项目基于 **MIT License** 开源，详见 [LICENSE](LICENSE)。  
核心 SSH2 算法兼容层、多跳连接转发、代理隧道、SFTP 文件读写与并发流式传输引擎汲取并致敬自优秀开源项目 [electerm/electerm](https://github.com/electerm/electerm)。
