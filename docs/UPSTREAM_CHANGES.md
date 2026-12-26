# NexFuxa 上游修改清单

## 官方基线与登记范围

当前集成基线为 frangoteam/FUXA `cd5ced49bcae2c6c9efedd734101d077a826c930`。仅在核实官方更新并完成集成审计时推进基线。日常开发只更新相关登记。

优先复用原生能力和现有 Adapter。客户端扩展放在 `client/src/app/nexfuxa/`，服务端扩展放在 `server/nexfuxa/`，图形资源放在 `custom/widgets/`。Engineering 保持为独立离线应用。详见[项目架构边界](../AGENTS.md#architecture-boundaries)。

[CI 白名单检查](../.github/workflows/nexfuxa-ci.yml)读取上面的基线及下表第一列。保留基线格式、完整小写 SHA 和每行首列的反引号路径。仅正式登记使用这种表格格式，每个路径登记一次。CI 对部分目录的新增文件有豁免，基线中已存在的文件即使位于这些目录也需核查。不要登记构建产物、临时文件或计划中的修改。

## 原生修改登记表

移除条件用于判断何时可以撤销对应的原生修改。先确认替代方案覆盖现有行为并通过相关回归，再随代码变更删除登记。

| 原生文件 | 所属模块 | 修改目的 | 原生能力及缺口 | 移除条件 |
| --- | --- | --- | --- | --- |
| `mkdocs.yml` | 文档导航 | 在 Setup Alarms 下方链接外部报警指南 | 显式导航不自动收录新增页面 | 原生支持扩展目录自动发现 |
| `client/src/app/app.module.ts` | 编辑器 | 注册 BindingEditorComponent 与 AlarmSourceComponent | NgModule 支持组件声明，属性编辑器仍需显式注册 | 扩展可独立注册属性编辑器 |
| `client/src/app/device/device-property/device-property.component.html` | ADS 设备配置 | 在 ADSclient 分支挂载报警来源配置组件 | 现有 DeviceAdapter 只映射内部 Tag，未提供属性面板插槽 | 原生支持驱动属性面板扩展 |
| `client/src/app/editor/editor.component.ts` | 编辑器历史 | 保存对象绑定修改前后的快照，撤销或重做时恢复配置、保存视图并刷新 SVG 映射 | 复用 Undo Manager，属性回调未自动记录对象绑定变更 | 通用属性历史能完整恢复绑定与视图映射 |
| `client/src/app/gauges/gauge-property/flex-widget-property/flex-widget-property.component.html` | 绑定属性 | 接入绑定编辑器及预览，仅列出需手动配置的参数 | 原生参数列表不区分由 Profile 或对象管理的参数 | 原生属性扩展可提供绑定预览和参数筛选 |
| `client/src/app/gauges/gauge-property/gauge-property.component.html` | 绑定属性 | 对 objectBinding 隐藏 Events 和 Actions 页签 | 原生页签按控件能力显示，未判断对象绑定模式 | 页签支持按绑定模式声明可用性 |
| `client/src/app/resources/lib-widgets/lib-widgets.component.html` | Widget 资源库 | 提供 Valve Symbol 入口，调用原生 onSelect 加载资源 | 原生选择器可加载 SVG，默认列表没有该资源入口 | 扩展资源可通过清单或注册接口加入列表 |
| `client/src/app/gauges/controls/html-image/html-image.component.ts` | SVG 适配 | 导入时应用绑定元数据，清理脚本节点，隔离只读回调并向同一 Tag 的全部参数分发更新 | 复用原生 SVG 导入和脚本编译，默认回调未区分只读模式，更新分发不覆盖全部匹配参数 | 原生导入、脚本清理、只读保护和多参数分发均等效 |
| `client/src/app/fuxa-view/fuxa-view.component.ts` | View 与 Faceplate | 通过 ViewAdapter 接入实例准备、事件、参数映射和销毁，忽略已关闭视图的迟到加载结果 | 复用 scopeView、Dialog、Card 和变量映射，补足无变量映射实例的隔离与订阅清理 | 原生实例生命周期覆盖上下文传递、异步加载和资源释放 |
| `client/src/app/fuxa-view/fuxa-view.component.html` | View 容器 | 为 content 容器添加实例前缀 | 已有 viewIdPrefix，原容器 ID 固定 | 重复视图原生生成独立容器 ID |
| `client/src/app/gauges/gauges.component.ts` | 控件生命周期 | 释放最后一个订阅者对应的映射和事件引用，以控件 ID 区分同名图表 | unbindGauge 遗留空键，图表使用共享名称 | 原生解绑可完整清理且同名图表互不干扰 |
| `client/src/app/_services/script.service.ts` | 脚本作用域 | 注入本次脚本执行使用的对象查找与调用函数 | 默认按全局名称查找首项，无法区分不同实例内的同名对象 | 脚本 API 支持按视图实例查找和调用对象 |
| `client/src/app/_services/hmi.service.ts` | 阀门操作 | 使用在线 Socket 的 volatile 请求、序号与超时回执 | 通用 set 会乐观更新本地值且没有命令回执 | 原生提供不可缓存且有回执的操作接口 |
| `server/runtime/alarms/index.js` | 报警管理 | 接入 Provider 生命周期、实时列表、状态、历史权限和确认路由 | 原生管理器只加载 Tag 条件，缺少外部事件入口 | 原生支持按来源注册及鉴权的报警接口 |
| `server/runtime/alarms/alarmstorage.js` | 报警存储 | 复用原生连接，串行执行事务并调用外部元数据迁移和批写适配器 | 原生存储不保留外部身份和权限，无法区分条件重载与外部状态 | 原生支持带来源元数据的事务写入与恢复 |
| `server/runtime/index.js` | Socket 与对象导入 | 注册保存来源校验的阀门命令，批量导入后刷新设备并通知页面 | 通用 set 不复核画面来源，原生更新一次处理一台设备 | 原生提供带来源鉴权的操作及批量更新事件 |
| `server/runtime/devices/adsclient/index.js` | ADS 适配 | 记录 BOOL 实时采样、失联清理及单次写入回执 | 普通 setValue 捕获异常后无法区分失败 | 原生提供在线采样时间、连接事件及明确的写结果 |
| `client/src/app/_models/project.ts` | 设备导入 | 注册 import-objects 批处理命令 | 原生命令逐台写入 | 原生支持原子批量导入 |
| `client/src/app/_services/project.service.ts` | 工程服务 | 校验并预览设备合并，确认后批量提交 | 原生 importDevices 逐台更新 | 导入服务支持验证和事务 |
| `client/src/app/device/device.component.ts` | 导入入口 | 区分 V2 清单和普通设备，拒绝模板重建 ID | 模板会重建引用 | 原生导入识别对象引用 |
| `server/runtime/project/index.js` | 工程存储 | 路由到对象导入适配器，事务完成后更新内存 | 原生单项先修改内存 | 原生批量操作提供提交后发布 |
| `server/package.json` | 服务构建 | 编译与客户端共用的对象解析器 | 服务端 tsc 默认仅包含 server | 原生跨端共享契约包 |
| `server/test/authorization/daqResponseScope.test.js` | 历史查询隔离回归 | 注入实际阀门 Socket 处理模块 | 测试 VM 只允许显式依赖 | 原生测试提供统一 Socket 扩展加载机制 |
| `server/test/integration/daqSocketSessions.test.js` | 历史查询会话回归 | 注入实际阀门 Socket 处理模块 | 测试 VM 只允许显式依赖 | 原生测试提供统一 Socket 扩展加载机制 |
| `server/test/integration/deviceTagsSubscribe.test.js` | 设备订阅回归 | 注入实际阀门 Socket 处理模块 | 测试 VM 只允许显式依赖 | 原生测试提供统一 Socket 扩展加载机制 |
| `server/test/integration/tagPermissionBroadcast.test.js` | 权限广播回归 | 注入实际阀门 Socket 处理模块 | 测试 VM 只允许显式依赖 | 原生测试提供统一 Socket 扩展加载机制 |
| `server/runtime/devices/device.js` | ADS 恢复 | 写出历史值前调用 canRestore 校验当前 Tag 和命令地址 | 原生恢复路径直接使用历史记录，可能包含已禁用恢复的值 | 原生恢复逻辑执行等效校验并排除受保护命令 |
| `client/angular.json` | 前端构建 | 将两种 Valve Symbol SVG 输出至 assets/nexfuxa | Angular 支持 assets 映射，默认输入不含仓库级 Widget 目录 | 默认资源机制可发布同一授权资产并保持访问路径 |
| `Dockerfile` | 镜像构建 | 在客户端构建阶段复制两种 Valve Symbol SVG，供 Angular 读取 | 默认仅复制客户端目录，缺少上述 assets 映射的外部输入 | 镜像构建阶段可直接获取所需 Widget 资源 |
| `client/test/svg-widget-colors.test.cjs` | SVG 回归 | 在浏览器测试环境注册绑定与 Adapter 模块 | 测试自行装载模块，无法自动解析新增的导入依赖 | 测试加载器能自行解析这些依赖 |
| `client/test/widget-shared-tag-bindings.test.cjs` | 共享 Tag 回归 | 向测试 VM 提供绑定只读判定 | VM 仅能访问显式注入的依赖 | 测试环境可直接加载所需判定逻辑 |
| `.gitignore` | 仓库管理 | 保留根 AGENTS.md 和项目组件技能，排除本地运行数据与临时证据 | 上游规则忽略指令和技能，未覆盖项目本地目录 | 默认规则满足项目文件跟踪和本地数据排除要求 |

## 运行边界

### 传统绑定与对象绑定

- **传统 Profile**：导入 [NexPlc_Valve.svg](../custom/widgets/valves/NexPlc_Valve.svg) 后可使用 Manual 或 Prefix Binding。选择设备、填写前缀并核对预览。共享 View 可选 Inherit Faceplate Binding，由源 Widget 通过原生 Open Dialog 或 Open Card 传入上下文。
- **Object Binding V2**：从资源库选择 [NexFuxa_ValveSymbol.svg](../custom/widgets/valves/NexFuxa_ValveSymbol.svg)。导入时，[Adapter](../client/src/app/nexfuxa/adapter.ts) 优先识别同时带有 `data-object-binding="2"` 和 `data-nexfuxa-valve-symbol` 的元数据，再考虑传统 Profile。通过 Prefix 选择对象，保存的引用是 `objectBinding.schemaVersion = 2` 和 `instanceId`。旧绑定仅在有合适目标且用户明确迁移时转换。
- **控件操作**：Prefix、Inherit 和对象绑定不注册可写 postValue。已有 Valve Symbol 仍为只读。仅新建并保存的顶层 [Gate Valve](../custom/widgets/valves/README.md#gate-valve) 通过专用 Socket 事件请求开、关、复位。配置页保持只读。

### 工程导入与 ADS 恢复

只向隔离环境导入可信工程副本。先导出并核查设备启用状态、连接参数、命令地址、历史恢复值和脚本。Engineering 导出的 devices.json 通过 Import Devices 导入。导出副本和目标外部设备都须禁用。核对预览中新增、更新和移除的对象引用，确认后按设备与 Tag ID 合并，保留其他 Tag。服务端从完整仓库运行 `npm --prefix server run build`，运行时无需 Engineering 在线。

[服务端 Adapter](../server/nexfuxa/adapter.js) 仅对 ADSclient 执行这项历史恢复过滤。当前设备类型与 Tag ID 必须匹配，`tag.daq.restored` 必须严格为 true，地址必须是非空字符串。去除首尾空白后，按完整地址或点分隔的末尾字段忽略大小写匹配，排除 `Cmd.Extend`、`Cmd.Retract`、`Cmd.Reset` 和 `Cmd.LifetimeReset`。

[命令约束](../AGENTS.md#plc-and-runtime-safety)要求 ADS 命令仅在线单次发送，禁止恢复、缓存、重试和重放。上述过滤只覆盖历史恢复路径。别名、其他协议和其他写入路径需独立审核，不能据此推断端到端交付行为。

## 上游升级审计

按[官方更新流程](GIT_WORKFLOW.md#official-updates)比较官方更新与定制修改。集成后对照已核实的目标 SHA 执行 `git diff --no-renames --name-status <target> HEAD`，逐项检查新增、修改和删除，优先采用已验证等效的官方实现。

按[验证指南](GIT_WORKFLOW.md#verification-and-ci)运行原生修改检查。CI 比较已提交的 HEAD 与登记基线。另行审查未提交差异、重复路径、失效登记和每项修改的必要性，不能仅为消除报错扩大白名单。
