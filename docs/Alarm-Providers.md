# NexFuxa 外部报警与 TwinCAT EventLogger

## 从现有 ADS 设备接入

在 NexFuxa 设备编辑器中选择已配置的 ADSclient，启用 EventLogger，打开高级设置，选择语言、来源范围、历史和权限，再保存设备及工程。先保持确认关闭。无需为 PLC 报警创建 Tag。旧工程没有此配置时不建立桥接连接。一个设备对应一个实例，多台 PLC 分别配置。相同目标配置两次会建立两个独立实例并分别计数。

设备的 `property.options.alarmProvider` 示例只允许读取。安全模式下请用原生权限对话框配置可见和操作范围。

```json
{
  "type": "twincat",
  "enabled": true,
  "alarms": true,
  "messages": false,
  "confirmation": false,
  "language": 2052,
  "group": "包装线",
  "minimumSeverity": "Warning",
  "eventClasses": [],
  "history": true,
  "historyHours": 24,
  "historyLimit": 5000,
  "timeoutMs": 15000,
  "reconnectMs": 1000
}
```

- 设备和来源都需启用。默认实例 ID 为设备键。手工指定 `id` 时保持唯一稳定，改 ID 或 AMS Net ID 会建立不同的历史来源。组为空时使用实例 ID。
- `sourceFilter` 是来源名区分大小写的子串，`eventClasses` 为允许的 GUID 数组，空数组不限。最低等级默认 Verbose。系统事件按同一规则筛选，没有独立系统事件分类开关。过滤在 Node 端执行，SDK 返回条数上限先于筛选生效。修改筛选不会删除已归档历史。
- `severityMap` 可覆盖默认映射。Critical 对应 highhigh，Error 对应 high，Warning 对应 low，Info、Verbose 和未映射等级对应 info。调整显示等级保留同一发生记录。
- SDK 的 `GetText` 按 LCID 请求文本，默认 2052，失败再试 1033，仍失败保留事件号并标明文本不可用。LCID 不保证翻译存在。已格式化文本不再注入变量值，以保留百分号、单位和中文。动态参数展开依赖目标事件定义和 SDK。

### 导入旧工程或设备配置

导入旧工程后，以该工程保存的配置为准。早期工程可能有 ADS 设备和变量，却没有 `property.options.alarmProvider`。这时 ADS 连接正常也不会启动 EventLogger 订阅，未启用来源不会产生 Bridge 通信警告。

单独导入带 `nexfuxa` 元数据的同 ID 设备时，文件中的 `property` 会整体替换原连接属性。导入前请保留所需的设备设置。导入后核对目标 AMS Net ID、EventLogger 开关、报警组、等级、语言、历史范围与权限，保存后检查活动报警和历史。不要把确认权限直接移用于其他目标。

### 消息与筛选

普通 Message 默认不记录。需要查看 Verbose 和 Info 时，打开“记录消息”，将最低等级设为 Verbose。需要补读时再开启“同步历史”并调整回溯范围。原生历史中这两个等级默认都显示为 info，原始 Severity 保存在元数据中。Notification 用于配置邮件通知规则，不提供活动日志查询。

|入口|可用筛选|
|---|---|
|顶部实时报警面板|可排序，没有交互式条件筛选|
|顶部报警面板 → ⋮ → 历史警报|选择起止日期并应用，当前不支持按等级、组或文本筛选|
|画面编辑器 → 表格 → 常规 → 警报表 → 铅笔图标（表定制器）→ 警报过滤器|预设优先级、文本、报警组和标签。文本与组按不区分大小写的子串匹配。外部报警没有 Tag，请留空标签条件|

“历史表”展示变量历史。筛选显示内容与修改来源采集范围是两项独立操作。

## Windows 桥接服务

实测环境为 Windows、Node 24.15、FUXA Server 1.3.6-3126、Angular 18.2、.NET SDK 9.0.312 编译 net8.0。需要 ASP.NET Core 8 Runtime、本机可工作的 TwinCAT ADS Router 和目标 EventLogger。按 [Beckhoff 文档](https://infosys.beckhoff.com/content/1033/tc3_eventlogger/index.html)及[官方示例](https://github.com/Beckhoff/Tc3Eventlogger_Samples)核对目标能力。

选择独立进程使用[官方 SDK 2.10.2](https://www.nuget.org/packages/Beckhoff.TwinCAT.TcEventLoggerAdsProxy.Net/2.10.2)获取活动对象、日志、回调和确认。这样 Node 无需加载平台二进制或自行实现私有 ADS 报文。代价是需单独管理进程、凭据和网络。项目精确固定 NuGet 版本，分发前保留包内 MIT 许可及第三方声明，核对目标 TwinCAT 许可。Node 沿用 ws 和 sqlite3。普通 ADS 设备继续使用原可选驱动，配置测试使用 ads-client 2.1.0。

1. 在运行桥接器的 Windows 主机核对本地 AMS Net ID、已授权的目标路由和目标返回路由。用 TwinCAT 工具核对目标与当前账号能读取的事件。新建路由或更改防火墙需要现场授权。设备地址中 `:851` 为 PLC Runtime 端口，桥接器只使用前面的六段 AMS Net ID，走 Windows 本地路由。设备原有 `router`、轮询周期和 Tag 不变。
2. 在仓库根目录用 PowerShell 发布到独立目录。示例要求先通过密钥管理工具向两个进程注入同一个 `NEX_ALARM_TOKEN`，推荐随机 32 字节的十六进制串，服务要求至少 32 字符。不要把密钥写入工程、命令行参数或日志。

```powershell
dotnet publish server/nexfuxa/alarms/bridge/EventLoggerBridge.csproj -c Release --artifacts-path "$PWD/_reports/bridge-build" -o "$PWD/_reports/bridge-release"
$env:NEX_ALARM_TARGETS = Read-Host '允许读取的 AMS Net ID，多个用逗号分隔'
$env:NEX_ALARM_CONFIRM_TARGETS = ''
dotnet "$PWD/_reports/bridge-release/EventLoggerBridge.dll"
```

3. 桥接器仅监听 127.0.0.1，默认端口 18761，可用 `NEX_ALARM_PORT` 改动。另开同样注入密钥的终端，检查 `Invoke-RestMethod http://127.0.0.1:18761/health -Headers @{Authorization="Bearer $env:NEX_ALARM_TOKEN"}`。应返回 protocol 1 和 sdk 2.10.2。健康检查只验证服务，PLC 连接由订阅触发。正式运行可由受控进程管理器托管发布目录，限制账号和日志访问。前台测试用 Ctrl+C 停止自己的进程。
4. 同机 Node 默认连接 `ws://127.0.0.1:18761/v1/events`。按现有方式启动 NexFuxa，打开原生报警面板并查历史。凭据和端点只在宿主环境配置，工程不能覆盖。未启用来源无需安装 .NET 服务。

### Docker Desktop 与 Windows Bridge 一键启停

适用 Windows x64、Docker Desktop 本地 Linux 容器和已打通目标路由的 Windows ADS Router。需要支持 [Compose provider](https://docs.docker.com/compose/how-tos/provider-services/) 的 Windows 版 Compose，实测 v5.8.1。请在宿主机的本地用户目录解压，避免共享目录。使用同一个 Windows 用户启动和停止。运行端无需安装 Node 或 .NET，也无需另外部署反向代理。

1. 启动 Docker Desktop，确认目标六段 AMS Net ID 在包内 `targets.txt` 中，多个用英文逗号分隔。预留 1882 和 18761。打包版固定禁用 EventLogger 确认。
2. 双击 `Start.cmd`。正式在线包按固定镜像摘要从 Docker Hub 拉取缺少的镜像，离线包从 `runtime.tar` 导入。启动 Bridge 和 Runtime 后等待 HTTP 健康检查。打开 [NexFuxa](http://127.0.0.1:1882)。健康检查不代表 PLC 已在线。公开包的 `targets.txt` 默认为空，须先填写。发布与校验方法见 [Git 工作流](GIT_WORKFLOW.md#nexfuxa-release)。
3. 新机器上按本文开头的步骤配置 ADS 设备和报警来源，普通 ADS Router 可使用 `host.docker.internal:48898`。允许列表只授权连接，部署包不携带工程、历史或账号。默认初始数据卷为 `nexfuxa-eventlogger_runtime-data`，维护切换后通过根目录 Version.cmd 查看当前卷。
4. 双击 `Stop.cmd` 关闭本套容器和 Bridge，保留数据卷。需要换目标时先停止，编辑允许列表后重新启动。不要同时运行多份包或使用 `down -v`。

使用维护脚本的部署请始终从原安装目录执行 Start.cmd 和 Stop.cmd，直接运行 Compose 可能指向旧版本和旧数据卷。升级、备份、恢复、保留最新数据回滚及 v0.1.0 接入见[部署维护指南](../server/nexfuxa/deployment/README.md)。Compose 在 Windows 上调用 `bridge-provider.cmd`，按 PID、可执行文件路径和创建时间核对进程，停止时发送专用退出信号。单独执行 `docker start`、点击 Docker Desktop 中单个容器的启动按钮或仅重启 Docker 引擎不会触发宿主机 provider。启动失败时检查端口、PowerShell 脚本执行权限、`docker compose ps` 和 `docker compose logs --tail 100 runtime`。

Bridge 只监听 Windows 回环地址。容器通过 `wss://host.docker.internal:18761/v1/events` 访问它。Bridge 每次启动生成证书，容器每次连接读取只读挂载的公钥证书并校验主机名。首次运行生成的随机令牌保存在当前运行版本目录下的 `state/connection`。不要分享运行过的目录，应分发原始 ZIP。普通 ADS 端口和 Bridge 端口用途不同。

**通信告警**　启用设备及 EventLogger 后，初次连接失败或会话中断时，每个来源产生一条 low 级实时警告，继承来源权限和报警组，可按 Bridge 搜索。原有 PLC 报警保留并标记 stale。重试不重复计数，警告不可确认，也不进入 PLC 事件历史。Bridge 恢复且快照和历史核对完成后自动消除。该警告也可能由路由、鉴权或目标离线引起。如需恢复意外退出的 Bridge，可在根目录通过 Stop.cmd 和 Start.cmd 重启部署。Runtime 自动重连，不会重发命令。

### 从源码生成离线包

在仓库根目录使用 Git、tar、Node 24、.NET SDK 8 或兼容 SDK、Windows PowerShell 和 Docker Desktop 构建。首次构建需要联网下载依赖。

```powershell
$targets = Read-Host '允许访问的 AMS Net ID'
.\server\nexfuxa\deployment\Build.ps1 -Targets $targets
```

默认生成 `_reports/NexFuxa-Win64` 和同名 ZIP。已有目录受保护，可用 `-Output` 指定新目录。传入 `-ClientDist` 可复用同一源码的 Angular 生产构建。脚本仅取 Git 跟踪的产品输入和部署目录指定文件，隔离执行构建。上游 Dockerfile 的 server-builder 阶段负责 Linux 原生依赖，部署层附带 ads-client 2.1.0，本包未安装可选 ODBC 驱动。上游 Dockerfile、compose.yml 保持不变。

## 运行链与开发接口

```mermaid
flowchart LR
  PLC[TwinCAT EventLogger] --> SDK[Windows .NET SDK]
  SDK <-->|WebSocket v1| TC[twincat.js]
  TC <--> R[Registry]
  Other[其他 Provider] <--> R
  R <--> A[AlarmAdapter]
  A <--> S[SQLite 存储适配器]
  S <--> DB[(alarms 和 chronicle)]
  A <--> M[AlarmsManager]
  Tags[原生 Tag 条件] --> M
  M <-->|REST 和 Socket.IO| UI[原生报警控件及历史页]
```

原生管理器加载工程、计算 Tag 条件并触发 `alarms-status:changed`。外部事件通过同一个管理器通知，Runtime 为各客户端计算 `alarms-status`。`GET /api/alarms` 合并实时列表，`GET /api/alarmsHistory` 返回原生历史结构，`POST /api/alarmack` 进入 `setAlarmAck`。按 Tag ID 过滤时排除无 Tag 的外部记录。原生组件没有新增列，质量字段 `quality`、来源详情和历史完整性警告不会自动显示为专用指示灯。

新增类型参见 `server/nexfuxa/alarms/registry.js`、`twincat.js` 和测试中的 `mockProvider.js`。

1. 在适配器初始化时用 `registry.register(type, config => new Provider(config))` 注册工厂。每次重连创建新对象。声明 `capabilities`，包含 history、activeSnapshot、realtimeEvents、acknowledgement、localization、messages。当前生命周期要求支持快照和订阅。不要按客户端创建连接。
2. 实现 `connect(signal)`，响应取消。`subscribe(next, fail)` 返回取消订阅函数，连接失败时调用 fail。`getActiveAlarms()` 返回数组，`getHistory()` 为按批返回数组的异步迭代器。支持确认时实现 `acknowledge(occurrence, user)`，返回已由来源证实的完整事件。`disconnect()` 和可选 `dispose()` 应能安全重复清理。
3. 事件必须可序列化为 JSON。提供非空字符串 `externalOccurrenceId`、毫秒整数 `raisedAt`、字符串 `text`，按来源补充 kind、eventClass、eventId、sourceGuid、sourceId、source、externalAlarmId、severity、requiresConfirmation、clearedAt、confirmedAt、acknowledgedBy 和 formatted。实例内 occurrence 必须唯一，可用于独立寻址确认。通过 `getConnectionStatus(id)` 检查状态，`resync(config)` 重建实例，`stop(id)`、`stopAll()`、`unregister(type)` 负责释放。
4. 在 NexFuxa 配置组件中实现该来源独有选项，保持凭据在服务端。用隔离的 SQLite、模拟来源和真实浏览器覆盖重连、权限、去重和命令失败。Mock 只由测试注册。

## 状态、权限与命令

|事件|原生状态|当前列表和计数|
|---|---|---|
|发生，尚未恢复|N|保留|
|已确认，尚未恢复|NA|保留|
|恢复，仍需确认|NF|保留至确认|
|恢复且无需再确认|NF|移出，保留历史|
|普通消息|NF|只写历史，结束时间等于发生时间|

`ontime/offtime/acktime` 分别使用来源发生、恢复和确认时间。尚无相应时间时为 0。`toack` 为 -1 表示无需确认，0 表示不可操作，1 表示允许请求。失联保留最后状态及计数，标为 stale，禁止确认。不能仅因快照缺项推断恢复。若离线期间的恢复记录已被 PLC 淘汰，该条可能长期保留为 stale，须对照现场日志核查。

安全模式沿用组掩码 `permission` 或 `permissionRoles.show/enabled`。未配置或格式错误时仅管理员可见且不可确认。显式零掩码或空角色列表按原生权限解释，投运前用实际账号验证。活动来源按当前配置过滤历史，移除或停用后使用记录保存时的权限，之后的权限收紧不会追溯改写归档。禁止将无鉴权环境用于现场确认。

确认需要来源 `confirmation=true`、桥接器 `NEX_ALARM_CONFIRM_TARGETS` 包含该目标、会话在线、记录已核对且用户有权。全部确认固定点击时的集合，先检查原生权限，原生拒绝会中止请求。外部逐条跳过无权、不需要或无法提供确认能力的记录。桥接器检查会话、递增命令号、过期时间及活动实例，再调用一次 `Confirm()`。不调用 ConfirmAll，不复位设备，不自动重发。Node 等待相同实例确认事件。来源未提供操作者时记录 external。失败可返回 409，部分成功不会撤销。超时后应重新读取状态，不能推断 PLC 未执行。双方主机需校时。

## SQLite 与断线补偿

- 首次打开数据库时幂等添加 `alarms.provider` 和 `chronicle.provider` 两个可空 TEXT 列，JSON 包含原始事件、来源键、实例、权限和状态。旧行保持 NULL。`alarm_provider_sync(source, through)` 保存各来源成功补读的发生时间进度。新增 external_occurrence 局部唯一索引和 alarm_time、alarm_history_page、native_alarms 查询索引。使用支持 JSON 运算符的 SQLite，实测 3.44.2。
- 来源键包含类型、实例、设备键、AMS Net ID。TwinCAT 发生键包含 EventClass、EventId、SourceGuid、SourceId、来源名、事件类别和原始发生 FILETIME。使用 SHA-256 生成固定长度键。原生名称后缀保留原始等级。FILETIME 用十进制字符串保存，UTC 转 Unix 毫秒供原生时间控件显示。相同毫秒、不同原始身份不会合并。
- 先注册 SDK 回调，再读取活动快照及可选历史，最后消费初始化期间的事件。桥接队列 8192，Node 实时队列 16384，超限中断并重连。历史每帧最多 128 条，有背压。每次写入最多 256 条，共用串行连接与事务，失败回滚。已确认或已恢复的时间不会被旧快照撤销。单独的历史行不会新建活动项。原生保留期清理跳过仍在活动表中的外部记录。
- 历史开启时，从上次成功进度向前重叠 historyHours 小时，初次以当前时间为基准。SDK 获取最近 historyLimit 条，上限十万。按发生、确认、恢复时间取最大值判定是否落入范围。末批成功才推进进度。关闭补读仍会保存实时事件。历史查询按发生时间和 Sn 倒序每页 512 条，固定查询开始的最大 Sn，原生 API 仍返回整个结果集。大范围查询要预留内存。
- 会话空闲约 2 秒发送心跳。断开后退避重连，最长 60 秒。`history coverage uncertain` 表示最早记录未到达窗口起点，可能是日志很少，也可能已截断。检查目标保留策略、筛选条件、时钟和 limit。无法从已经消失的日志中恢复数据，不保证任意断线时长下零丢失。

## 故障定位及回滚

健康检查 401 时比对两个进程注入的密钥。握手 400 时检查允许列表、六段 Net ID、语言和条数。连接拒绝先查桥接进程及端口，再查代理证书和 WebSocket 转发。健康正常但无快照时检查 ADS 双向路由、目标 EventLogger、SDK 依赖和权限。记录存在却看不到时检查组、角色、最低等级、来源过滤和历史时间范围。数据库错误先检查磁盘容量、访问权限、SQLite 版本及是否被其他进程占用，保留原库诊断。

升级前经授权离线备份工程、完整数据目录和原版本。先用副本验证迁移。功能回退可禁用来源并重载工程，历史仍保留。完整版本回退需获批后在维护窗口停用相关进程，保存升级后的数据，恢复配套旧程序与升级前备份，再验证原生报警及权限。旧版本无法识别来源权限，禁止直接用旧程序打开新库。不要删除生产卷或手工删列。升级后产生的记录须单独保全。

## 验证和性能基线

在隔离目录按仓库 CI 安装依赖，构建服务端与生产版客户端。浏览器测试需要 Python Playwright 和 Chromium，`FUXA_TEST_CLIENT_DIST` 指向生产版 dist，`FUXA_TEST_ADS_PACKAGES` 指向含 node_modules/ads-client 2.1.0 的测试目录。以下命令从仓库根目录运行。

```powershell
node server/node_modules/mocha/bin/mocha.js server/test/alarms --timeout 10000
node server/test/alarms/provider-benchmark.cjs
python client/test/alarm-source-e2e.py
foreach ($mode in '0','1') {
    $env:ALARM_TEST_ROLES = $mode
    python client/test/alarm-provider-e2e.py
}
```

报警 Mocha 37 项通过，覆盖旧库重复迁移、跨来源身份、权限、部分失败、断线警告、补偿、迟到事件、启停和 WebSocket 协议。Docker Desktop 连接 TC-VM 时，Chromium 原生面板实测正常 3 条、Bridge 中断 4 条、恢复 3 条，历史保持 311 条。前期客户端 140 项、NexFuxa 和阀门 15 项通过。Chromium 使用隔离 Runtime、真实 SQLite 和模拟事件验证 ADS 设置保存重载、两种权限模式、原生变量共存、计数、中文文本、单条及全部确认、历史与重启。Widget Prefix、Valve Symbol、Faceplate、View Instance 回归通过。未运行包含 QuestDB 的整个服务端套件。

性能样本来自 Windows i7-11800H，双 Mock 实例，实时阶段三个本地 Socket.IO 客户端。CPU 按单核计算，包含同进程客户端。写入为批次含等待的毫秒数，状态延迟从注入到客户端收到覆盖该事件的计数，不含 PLC、浏览器绘制或刷新明细。前三行逐步追加到目标数量。

|场景|耗时 ms|CPU %|峰值 RSS MiB|事件循环最大 ms|写入 P95 ms|状态 P95 ms|最大积压条数|
|---|---:|---:|---:|---:|---:|---:|---:|
|1000 活动|124|101|72|11.94|55.54|112.06|1000|
|5000 活动|646|63|83|12.39|93.67|633.07|4000|
|10000 活动|1119|53|98|12.76|131.25|1051.29|5000|
|100 条/秒，30 秒|30055|40|102|15.98|33.11|52.45|10|
|1000 条/秒，3 秒|3075|52|104|11.80|47.75|84.89|124|
|补至十万条|15852|58|232|21.02|113.39|—|2048|
|十万条查询|1958|107|241|23.13|—|—|0|

实时最终 16000 个身份、历史查询十万条均未检出丢失或重复。分页使本次查询最大循环停顿从 1191 ms 降至 23 ms，查询本身从约 1.70 秒增至 1.96 秒。5 次断线、3 次工程重载和启停后保留两个连接，每实例各一个事件和断线监听器，停止时均释放。以上是测试机样本，不是生产容量承诺。

## 真实 PLC 验收清单

1. 只读环境保持两处确认开关关闭。核对桥接版本、授权和路由，按同一目标及历史条数对比 SDK 与 Runtime。TC-VM 实测最近 500 条请求返回 311 条，其中 54 条报警、257 条消息，51 条已恢复，3 条当前 high 报警，两条在同一毫秒。311 条文本非空，8 条含汉字。未取得确认样本。
2. 只中断隔离测试桥接器，检查失联时保留活动项并禁止确认。重启桥接器后核对来源键、质量和历史。实测三条均由 stale 恢复 good，身份不变，历史仍为 311 条。8760 小时窗口出现覆盖告警，无法证明整年历史完整。
3. 待隔离 PLC 自然产生事件或由现场授权人员安排测试时，对照 EventLogger 检查多 Source、实时发生、带参数中文、恢复和外部确认时间。只读观察期没有捕获新回调。多 PLC 并发及这些状态变化目前主要由模拟测试覆盖。
4. 打包版固定禁用 PLC 确认，单独打开设备上的确认开关不会解除该限制。获得独立写入授权后，方可使用单独部署的桥接器在隔离目标验证拒绝、超时、单条、批量部分失败、其他 HMI 确认、断线无重放及审计身份。完成后撤销测试权限。本次未向真实 PLC 发出确认、复位、清历史或程序修改命令。
