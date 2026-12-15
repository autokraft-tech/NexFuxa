# NexFuxa 上游修改清单

重写基线为 frangoteam/FUXA `cd5ced49bcae2c6c9efedd734101d077a826c930`。升级时先检查上游是否已提供以下能力。业务代码放在 `client/src/app/nexfuxa/`，服务端出口适配放在 `server/nexfuxa/`。Engineering 为外部离线应用。

| 上游文件 | 接入模块与目的 | 可以直接使用的原生能力及缺口 |
| --- | --- | --- |
| `client/src/app/app.module.ts` | Adapter 注册 Binding 编辑器 | NgModule 可注册组件，缺少属性面板插槽 |
| `client/src/app/gauges/gauge-property/flex-widget-property/flex-widget-property.component.html` | Adapter 展示预览和未被 Profile 管理的手动参数 | 原生 flex-variable 仅手动绑定 |
| `client/src/app/gauges/controls/html-image/html-image.component.ts` | Adapter 读取 Profile、释放脚本节点、隔离只读回调、将同一 Tag 分发到全部绑定参数 | 复用原生 SVG 导入与脚本编译，原生 postValue 无模式限制 |
| `client/src/app/fuxa-view/fuxa-view.component.ts` | Adapter 连接 Binding、Faceplate 与 Components 的加载、事件、映射、销毁 | 复用 scopeView、Dialog、Card、变量映射，补足无映射实例、迟到加载与订阅清理 |
| `client/src/app/fuxa-view/fuxa-view.component.html` | Faceplate 隔离容器 ID | 复用 viewIdPrefix，原容器使用固定 ID |
| `client/src/app/gauges/gauges.component.ts` | Faceplate 释放最后一个订阅者和事件引用、区分同名图表 DOM | 原生 unbindGauge 遗留空键，图表使用共享名称 |
| `client/src/app/_services/script.service.ts` | Adapter 注入本次脚本执行的对象查找函数 | 原生对象查找按全局名称返回首项 |
| `server/runtime/devices/device.js` | Adapter 在历史值写出前检查 ADS Restore 和 Valve Cmd | 原生恢复路径直接使用历史记录 |
| `client/test/svg-widget-colors.test.cjs` | Adapter 加载导入时用到的 Profile 解析 | 原测试在浏览器中模拟模块，需要注册新依赖 |
| `client/test/widget-shared-tag-bindings.test.cjs` | Binding 加载只读判定 | 原测试 VM 仅加载显式提供的依赖 |
| `.gitignore` | 仓库规则 | 原生忽略 AGENTS 和全部技能，保留指定规则并排除本地数据和临时证据 |

## 运行边界

在编辑器导入 `custom/widgets/valves/NexFuxa_ValveSymbol.svg` 或原有 `NexPlc_Valve.svg`。选择 Prefix Binding，核对设备与预览。共享 View 内选 Inherit Faceplate Binding，由源 Widget 通过原生 Open Dialog 或 Open Card 打开。只读参数不注册 postValue。冻结规范中的新版操作和配置写入口未启用。

仅将可信工程副本导入隔离环境。原有工程应先导出设备，核查设备启用状态、连接参数、命令地址、历史恢复值及脚本。ADS 恢复仅接受当前仍启用 Restore 的 Tag，排除地址以 Cmd.Extend、Cmd.Retract、Cmd.Reset、Cmd.LifetimeReset 结尾的目标。别名或其他协议不能从这些地址推断，必须独立审核。工程转换不自动应用到运行中的设备。

