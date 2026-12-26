# NexFuxa Windows 部署维护

在同一台 Windows 电脑、同一 Docker Desktop Linux 环境、同一用户下操作。固定使用一个本地安装目录，例如 `D:\NexFuxa`，避免共享盘和过长路径。首次启动前填写根目录 `targets.txt`，仅允许需要连接的六段 AMS Net ID。默认端口为 1882、18761。

**选择操作**　升级时使用 Update.cmd。想退回旧程序但保留最新工程和历史，用 Rollback.cmd。想把工程和历史恢复到指定时间，用 Restore.cmd。后两项都会先备份当前数据。

## 首次部署

适用于 Windows x64、Windows PowerShell 5.1、Docker Desktop Linux/amd64 和支持 Compose provider 的 Windows Docker Compose（实测 v5.8.1）。需要访问 TwinCAT 时，先配置 Windows ADS Router 和目标路由。Bridge 已自包含，无需另装 .NET。在线升级使用系统 curl.exe，离线镜像检查使用 tar.exe。

从 [GitHub Releases](https://github.com/autokraft-tech/NexFuxa/releases) 下载同一版的 SHA256SUMS 和一个 Windows ZIP。在线包按摘要拉取镜像，离线包自带 runtime.tar。以下命令在 PowerShell 执行，替换下载路径、版本和 AMS Net ID。原版 v0.1.0 仅含启动和停止入口，维护功能按下一节安装。

```powershell
docker info --format '{{.OSType}}/{{.Architecture}}'
docker compose version
Set-Location D:\Downloads
$zip = 'NexFuxa-0.1.0-win-x64-online.zip'
$hash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash
if ((Get-Content .\SHA256SUMS) -notcontains "$hash  $zip") { throw 'ZIP checksum mismatch' }
if (Test-Path D:\NexFuxa) { throw '安装目录已存在，请按升级步骤操作' }
Expand-Archive -LiteralPath $zip -DestinationPath D:\NexFuxa
Set-Location D:\NexFuxa
Set-Content .\targets.txt '192.168.52.128.1.1' -Encoding Ascii
.\Start.cmd
```

多个 AMS Net ID 用英文逗号分隔，不写 `:851`。浏览器访问 [本机 NexFuxa](http://127.0.0.1:1882)。允许列表仅限制 Bridge 可连接的目标，仍需在工程里配置设备和 EventLogger。修改允许列表前先执行 `.\Stop.cmd`，修改后执行 `.\Start.cmd`。

## 已安装 v0.1.0

旧包没有维护入口。先保留旧目录副本，使用旧包的 Stop.cmd 停止服务。把新包的 Maintenance.ps1、README.md、Start.cmd、Stop.cmd、Backup.cmd、Restore.cmd、Rollback.cmd、Update.cmd、Version.cmd 复制到**原安装目录**。只替换入口，不覆盖 compose.yaml、Bridge 程序、targets.txt 或 state，也不要复制新版 version.txt。脚本可识别原版在线摘要和离线标签。使用自定义 COMPOSE_PROJECT_NAME 时继续设置原值。

在原目录运行 Version.cmd 确认原版本及数据卷，先执行 Backup.cmd，再运行 Update.cmd。全新安装可直接使用新版部署包。

以下示例假设维护工具包或含维护功能的新版部署包已经解压到 `D:\Downloads\NexFuxa-tools`。备份副本应放在安装目录之外。

```powershell
Set-Location D:\NexFuxa
.\Stop.cmd
if ($LASTEXITCODE) { throw '停服失败' }
$tools = 'D:\Downloads\NexFuxa-tools'
$files = 'Maintenance.ps1','README.md','Start.cmd','Stop.cmd','Backup.cmd',
         'Restore.cmd','Rollback.cmd','Update.cmd','Version.cmd'
foreach ($file in $files) {
    Copy-Item -LiteralPath (Join-Path $tools $file) -Destination . -Force -ErrorAction Stop
}
.\Version.cmd
.\Backup.cmd
```

## 常用操作

| 双击根目录入口 | 行为 |
| --- | --- |
| Start.cmd / Stop.cmd | 启停当前版本及 Bridge，保留数据卷。 |
| Version.cmd | 显示本地版本和卷名，再联网查询最新正式版。 |
| Backup.cmd | 确认后停服，对整个本地 /data 做冷备份并逐项比对，同时保存 targets.txt。原先运行的服务会重启。 |
| Update.cmd | 查询 GitHub 正式版，校验 ZIP 的 SHA-256，准备镜像。确认后停服、备份、复制当前数据、切换程序并启动。无新版时不切换。 |
| Rollback.cmd | 退回上一个程序版本，用最新数据的副本启动，保留升级后新增记录。仅支持上一次升级。 |
| Restore.cmd | 按编号选择备份。用当前程序打开快照，恢复当时的项目、数据库和 targets.txt。恢复前自动备份最新数据，可再恢复该备份撤销。 |

## 升级

始终从原安装目录运行命令。更新前打开 Docker Desktop，确认版本和数据卷正确。程序只会在手动触发后检查更新，日常启动不会追踪 latest。

```powershell
Set-Location D:\NexFuxa
.\Version.cmd
.\Update.cmd
```

无外网时，从可信发布页获取同一版本的离线 ZIP 和 SHA256SUMS，放在同一目录。保留原文件名，不要手动覆盖旧目录。用 PowerShell 指定本地包，也可使用已下载的在线包，在线包仍需镜像可用。

```powershell
.\Update.cmd -Package "D:\Downloads\NexFuxa-0.1.1-win-x64-offline.zip"
```

示例版本只用于演示命名。只使用可信的安装包和备份，校验和用于检出损坏。维护会中断采集，请安排停机窗口。停止期间产生的数据取决于设备自身的历史补录能力。启动完成后核对工程、PLC 通信、趋势和报警记录。健康检查不会验证 PLC 或保证跨版本业务兼容。

## 备份、程序回滚和快照恢复

以下命令按需要单独执行。维护命令默认询问确认，输入 `y` 继续。`-Yes` 可跳过确认，仅在已安排停机的自动化任务中使用。脚本返回非零退出码表示操作失败。

```powershell
# 创建备份并按时间查看目录
.\Backup.cmd
Get-ChildItem .\backups -Directory | Sort-Object Name -Descending
```

```powershell
# 回到上一个程序版本。带上升级后新增的工程修改、报警和趋势记录
.\Rollback.cmd
```

```powershell
# 按提示选择备份编号
.\Restore.cmd
```

也可以指定目录名。将示例替换为实际备份目录名，不要传入压缩文件路径。

```powershell
.\Restore.cmd -Snapshot 20261226-132107-279a5b00
```

例如升级前有一条报警，升级后又产生一条。回滚程序后应看到两条；若选择升级前的快照则只看到一条。选错快照时，找到本次恢复前自动创建的备份并再次执行恢复。根据时间和控制台输出确认备份名。

## 验收与排查

```powershell
Get-Content .\state\installation.json
$site = Get-Content .\state\installation.json -Raw | ConvertFrom-Json
docker volume inspect $site.volume
docker ps --filter "label=com.docker.compose.project=$($site.project)"
(Invoke-WebRequest -UseBasicParsing http://127.0.0.1:1882/).StatusCode
(Invoke-WebRequest -UseBasicParsing http://127.0.0.1:1882/api/alarms).StatusCode
docker compose -p $site.project logs --tail 100 runtime
```

正常情况下容器为 healthy，首页返回 200。启用认证的站点可能要求登录后才能访问报警接口。再到界面核对工程名称、画面、设备、变量、最近报警及同一时间范围内的趋势记录。若显示不同的安装目录或卷名，请停止操作并核对原安装目录、Docker 上下文和 Compose 项目名。

## 数据与故障恢复

- 初始默认卷是 `nexfuxa-eventlogger_runtime-data`。升级、回滚、恢复每次都创建新卷，先核对恢复文件并检查项目、报警和本地趋势 SQLite，再启动容器并检查 Bridge。通过后才更新 `state/installation.json`。新版本在 `versions/` 中，旧版本和卷不会自动删除。Compose 提示保留旧卷是预期行为。
- 始终使用**原目录根层**的入口。不要删除 state、versions、旧卷或原安装目录，不要直接运行子目录脚本、docker compose up 或 down -v。需要预留压缩包、解压后的程序、备份和完整数据副本的磁盘空间。定期将完整的 `backups/<时间-编号>/` 复制到受保护的异机存储。备份内含敏感配置，未加密。外部数据库、Windows ADS 路由、Bridge 临时证书和运行程序不包含在数据备份里。
- 切换失败时保留原卷，尝试恢复之前的运行状态。如果旧程序不兼容新数据，不会自动抹去新增记录。需要回到升级前时，先确认最新备份可用，再恢复升级前快照，必要时用匹配版本的程序打开；新旧历史不会自动合并。
- 在新机器恢复时，先准备匹配版本的安装包和空白数据卷，配置 ADS 路由和允许列表，运行一次 Start.cmd 和 Stop.cmd。将完整快照目录放入根目录 backups 下，通过 Restore.cmd 恢复。恢复后会启动服务，预先确认设备连接权限。

## 仓库开发与回归验证

以下命令仅在源码仓库根目录执行。构建需要 Node.js、npm、.NET 8 SDK、Docker 和 tar。示例输出是本地测试包，不会发布到 Docker Hub 或 GitHub。

```powershell
$out = Join-Path $PWD '_reports\NexFuxa-0.1.1-win-x64-offline'
$dep = '.\server\nexfuxa\deployment'
& "$dep\Build.ps1" -Targets '' -Image nxlab/runtime:0.1.1 -Output $out
python "$dep\release.py" "$out.zip" nxlab/runtime:0.1.1
& "$dep\Test-Maintenance.ps1" -BaselineZip 'D:\Downloads\NexFuxa-0.1.0-win-x64-online.zip' -UpgradeZip "$out.zip"
```

使用 Python 3.11 或更高版本。测试前校验原始包，确保端口空闲。测试在独立 Compose 项目中写入禁用的 ADS 设备、工程配置、报警及趋势记录，验证备份、升级、程序回滚、恢复和撤销恢复。结束后停止测试服务，保留独立测试卷和临时目录供检查。未指定 --digest 时生成的在线预览包禁止拉取镜像，不能用于正式在线部署。
