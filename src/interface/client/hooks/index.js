// 客户端通用 hooks（在 factory 作用域内由构建器拼接）。
// useBox：可变盒子（替代 useState(() => ({ current: null }))[0]，语义等价、避免每次重建初始对象）。
function useBox(initial = null) {
  return React.useState(() => ({ current: initial }))[0]
}
