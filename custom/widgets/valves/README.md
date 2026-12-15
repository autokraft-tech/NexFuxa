# NexPlc valve widget

In the FUXA editor, import **custom/widgets/valves/NexPlc_Valve.svg** and place a valve. Set `_ps_label` to the desired display name. Create or select six read-only ADS variables using the V101 paths below, then bind each variable in the SVG properties panel:

| Parameter | ADS symbol |
| --- | --- |
| `_pb_extended` | `GVL.g_aValve_HMI[1,1].Sts.Extended` |
| `_pb_retracted` | `GVL.g_aValve_HMI[1,1].Sts.Retracted` |
| `_pb_extending` | `GVL.g_aValve_HMI[1,1].Sts.Extending` |
| `_pb_retracting` | `GVL.g_aValve_HMI[1,1].Sts.Retracting` |
| `_pb_error` | `GVL.g_aValve_HMI[1,1].Sts.Error` |
| `_pb_isManualMode` | `GVL.g_aValve_HMI[1,1].Sts.IsManualMode` |

Place another copy for each additional valve and bind its six parameters to that valve's array element. Each FUXA import receives its own SVG IDs and script module. No PLC writes are available from this widget. See [NexPlc.Valve.v1.md](NexPlc.Valve.v1.md) for the status rules and profile contract.

Run the focused tests with `node --test custom/widgets/valves/NexPlc_Valve.test.cjs`.

## SVG source and adaptation

The equipment graphic is reused from `D:\Will\Documents\source\repos\FUXA-SVG-Widgets\Proc. Engineering\Proc. Eng. Valves\25_Gate Valve (Double Acting Cylinder).svg` in `frangoteam/FUXA-SVG-Widgets`. The local library HEAD at inspection was `70e7c4a656d111c0428c77eb4b0409fc3670b8d5`; the actual source file SHA-256 was `3706a8b63f5481af2f983f526da2cae297f62ba46b78370627aec8e6554f1e82`.

Four existing candidates were compared: `01_Gate Valve.svg` has a plain gate body, `03_Ball Valve.svg` adds a ball enclosure, `24_Gate Valve (Single Acting Cylinder).svg` shows a single actuator port, and the selected `25_Gate Valve (Double Acting Cylinder).svg` shows two actuator ports. The selected drawing provides a recognizable actuated valve for the widget's bidirectional extend/retract status display.

The three source paths, actuator rectangle, and internal group transforms are retained unchanged. The copied equipment group is translated and uniformly scaled to fit the existing widget layout. Its outer ID becomes `valveSymbol`, and the valve-body path ID becomes `valveBody`; that path's `fill:none` style is removed so the existing status colors can fill the body. Black equipment outlines and actuator details are retained. The earlier hand-drawn equipment paths and circle are removed; the existing label, status band, and Manual/Auto badge remain.

The library's generic state/write script is replaced by the existing read-only NexPlc script. The six BOOL parameters, fault priority, conflict detection, independent-instance behavior, and V101 ADS paths remain defined by `NexPlc.Valve.v1`. The original library is not modified.

The library's MIT license permits copying, modification, and redistribution with its copyright and permission notice retained. The complete `Copyright (c) 2019-2025 frangoteam info@frangoteam.org` MIT notice is embedded in `NexPlc_Valve.svg` so it accompanies standalone downloads. Future widgets must follow [the SVG reuse policy](../../../docs/SVG_REUSE_POLICY.md).

## Optional prefix binding

The SVG now carries a six-status Binding Profile in non-executable metadata. After importing the updated asset, choose Prefix Binding in Properties, select an existing PLC Device and enter `#1` (for example `V101` or `V105_1_5`). The preview resolves actual saved Tag IDs; use a profile matching the existing names. Manual remains the default. Equipment geometry, source attribution and license are unchanged. See [integration details](../../../docs/UPSTREAM_CHANGES.md) for configuration.

All six status values must be valid before any live state, including FAULT or CONFLICT, is displayed. Disconnection or invalid feedback displays WAITING FOR DATA until the complete status set is received again. Reimport this updated SVG to apply the behavior to previously saved Widget snapshots; saved instances do not automatically synchronize their script with the library.

## NexFuxa Valve Symbol

`NexFuxa_ValveSymbol.svg` is a separate, read-only Widget for the Component UI Design System v1.0 native runtime. Import it into a NexFuxa View and configure existing Prefix/Inherit bindings; its property panel provides Compact, Standard, Detailed, Label, Description and equipment direction. It preserves the selected Valve25 geometry and carries the same complete MIT notice. The existing `NexPlc_Valve.svg` and its six-value gate are unchanged.

It uses the Valve25 source and MIT provenance documented above, retaining the three path geometries, actuator rectangle, internal transforms and dual ports; adaptations cover outer layout, state fill and non-scaling outlines. The complete license and source checksum accompany the SVG. This asset requires a client with the Valve Symbol native renderer; it does not execute its source library script, implement a new Faceplate, write commands/configuration, or automatically migrate saved Widgets.
