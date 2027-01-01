// 世界全书助手 —— 浏览器半包（右侧栏页签）：三块流程（载入 / 校验 / 产出）+ 四张设置卡。
// 设计说明与版本差异见 docs/代码解析.md#client
// 可改：面板内部实现（渲染 / 样式 / 交互）—— 改完必须 bump 下一行的 CLIENT_BUILD，否则用户浏览器跑旧面板。
// 不可改：面板动作名（/api/worldbook 的 action）、`data-wb-*` 属性、CSS 类名里被测试断言的那批（见 r6/r14）。
// 面板样式（DSH Client 模块元数据 stylesheets）：渲染器统一安装到 <head>，
// 生成 <style data-plugin="dsh-buildwordbook" data-path="client.css">；组件不再自带 <style>。
// 面板样式唯一源文件是同级 client.css；改完执行 `node scripts/build-client.mjs` 重新内联。
// >>> wb-client-css:start
// <<< wb-client-css:end

/**
 * DSH 0.2.2-rc.2+ / 0.3 的 Client 渲染器会把 meta().stylesheets 安装为
 * <style data-plugin="dsh-buildwordbook" data-path="client.css">；
 * 更早的 0.2.x 宿主忽略 meta，这时退回组件内 <style>，保证旧宿主仍有样式。
 */
function metaStylesheetInstalled() {
  try {
    if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return false
    return Boolean(document.querySelector('style[data-plugin="dsh-buildwordbook"][data-path="client.css"]'))
  } catch {
    return false
  }
}


window.__ModuleLoader__.load({
  id: 'dsh-buildwordbook',
  // DSH Client 模块元数据：样式文本延迟求值，由 ui-renderer 的 DocumentStyles 安装并随模块失效清理。
  meta: () => ({
    stylesheets: {
      'client.css': { text: () => CSS },
    },
  }),
  factory(require) {
    const React = require('react')
    const h = React.createElement

    let LOCALE_CTX = null
    const tr = (zh, en) => {
      try {
        const resolve = LOCALE_CTX && LOCALE_CTX.locale && LOCALE_CTX.locale.resolveText
        if (typeof resolve === 'function') return LOCALE_CTX.locale.resolveText({ zh: zh, en: en })
      } catch {

      }
      return zh
    }

// @include hooks/index.js
// @include transport/index.js
// @include state/index.js
// @include components/index.js

    function WorldbookBody(props) {
// @include sections/worldbook-logic.js
// @include sections/worldbook-view.js
// @include sections/worldbook-return.js
    }

// @include components/panel-root.js
    }
  },
})
