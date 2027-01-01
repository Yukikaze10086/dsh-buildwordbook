// 2.2.1：进程内可变运行时状态由组合根创建，经 ports.runtime.state 注入。
export function createRuntimeState() {
  return {
    activeChildren: new Map(),
    sessionWorkspaces: new Map(),
    lastSubjectError: null,
    hostAgents: null,
  }
}
