      return h(
        'div',
        { className: 'wb-root', ref: rootRef },
        inlineStyleFallback,
        header,
        h(
          'div',
          { className: 'wb-shell', ref: shellRef },
          h('div', { className: listOpen ? 'wb-body wb-bodyNoScroll' : 'wb-body', ref: bodyScrollRef }, zones),
          inventorySheet,
        ),
        importModal,
        peakModal,
        signalModalView,
        onboardModal,
        splashScreen,
      )
