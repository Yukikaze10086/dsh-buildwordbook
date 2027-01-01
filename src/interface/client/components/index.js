    function Zone(props) {
      const primary = /^[①②③④⑤]/.test(String(props.title ?? ''))
      return h(
        'section',
        { className: `wb-zone${primary ? ' wb-zone--primary' : ''}${props.className ? ` ${props.className}` : ''}` },
        h('h4', { className: 'wb-zoneHead' }, props.title),
        props.children,
      )
    }

    function LedSwitch(props) {
      const { label, desc, checked, onChange, danger = false, disabled = false } = props
      return h(
        'label',
        {
          className: `wb-led${checked ? ' on' : ''}${danger ? ' danger' : ''}${disabled ? ' disabled' : ''}`,
          key: label,
          title: desc,
        },
        h('input', {
          type: 'checkbox',
          checked,
          disabled,
          onChange: (ev) => {
            if (disabled) return
            onChange(ev.target.checked)
          },
        }),
        h('span', { className: 'wb-ledTrack' }, h('span', { className: 'wb-ledKnob' })),
        h(
          'span',
          { className: 'wb-ledMain' },
          h('span', { className: 'wb-ledTitle' }, label),
          desc ? h('span', { className: 'wb-ledDesc' }, desc) : null,
        ),
      )
    }

    function LedGroup(props) {
      const { label, desc, checked, onChange, children } = props
      return h(
        'details',
        { className: 'wb-dd wb-details wb-ledGroup', key: label },
        h(
          'summary',
          {
            className: 'wb-ddHead',

            onClick: (ev) => {
              if (ev.target && ev.target.closest && ev.target.closest('.wb-led')) ev.preventDefault()
            },
          },
          h(
            'label',
            { className: `wb-led${checked ? ' on' : ''}`, style: { flex: 1, margin: 0 }, title: desc },
            h('input', { type: 'checkbox', checked, onChange: (ev) => onChange(ev.target.checked) }),
            h('span', { className: 'wb-ledTrack' }, h('span', { className: 'wb-ledKnob' })),
            h('span', { className: 'wb-ledMain' }, h('span', { className: 'wb-ledTitle' }, label), desc ? h('span', { className: 'wb-ledDesc' }, desc) : null),
          ),
          h('span', { className: 'wb-ddChev' }),
        ),
        h('div', { className: 'wb-ddBody' }, children),
      )
    }

    function Card(props) {
      const [open, setOpen] = React.useState(props.defaultOpen !== false)
      return h(
        'details',
        {
          className: 'wb-dd card',
          style: typeof props.order === 'number' ? { order: props.order } : undefined,
          'data-order': typeof props.order === 'number' ? String(props.order) : undefined,
          open,

          onToggle: (ev) => {
            if (ev.target !== ev.currentTarget) return
            setOpen(Boolean(ev.target.open))
          },
        },
        h('summary', { className: 'wb-ddHead' }, h('span', { className: 'wb-ddValue' }, props.title ?? ''), h('span', { className: 'wb-ddChev' })),
        h(
          'div',
          { className: 'wb-ddBody' },
          props.children,
          props.hint ? h('p', { className: 'wb-cardHint' }, props.hint) : null,
        ),
      )
    }

    function WbDropdown(props) {
      const { value = '', options = [], groups = null, onPick, placeholder = '请选择', title = '', wide = false, compact = false, disabled = false, empty = '（暂无选项）' } = props
      const [open, setOpen] = React.useState(false)
      const [box] = React.useState(() => ({ current: null }))

      React.useEffect(() => {
        if (!open) return undefined
        const close = () => setOpen(false)
        const onDoc = (ev) => {
          const el = box.current
          if (el && !el.contains(ev.target)) setOpen(false)
        }

        const onKey = (ev) => {
          if (ev.key === 'Escape') close()
        }
        if (typeof document !== 'undefined' && document.addEventListener) {
          document.addEventListener('mousedown', onDoc)
          document.addEventListener('keydown', onKey)
        }
        return () => {
          if (typeof document !== 'undefined' && document.removeEventListener) {
            document.removeEventListener('mousedown', onDoc)
            document.removeEventListener('keydown', onKey)
          }
        }
      }, [open])

      const list = groups ? groups.reduce((acc, group) => acc.concat(group.items ?? []), []) : options
      const current = list.find((item) => String(item.value) === String(value))
      const pick = (next) => {
        setOpen(false)
        onPick?.(next)
      }
      const renderOption = (item) =>
        h(
          'button',
          {
            type: 'button',
            className: `wb-ddOption${String(item.value) === String(value) ? ' on' : ''}`,
            key: `o-${item.value}`,
            onClick: () => pick(item.value),
          },
          item.label,
        )

      return h(
        'details',
        {
          className: `wb-dd${wide ? ' fill' : ''}${compact ? ' compact' : ''}`,
          open,
          ref: (el) => {
            box.current = el
          },
          onToggle: (ev) => {

            if (ev.target !== ev.currentTarget) return
            setOpen(Boolean(ev.target.open))
          },
        },
        h(
          'summary',
          {
            className: 'wb-ddHead',
            title: title || (disabled ? '当前不可用' : placeholder),
            onClick: (ev) => {
              if (disabled) ev.preventDefault()
            },
          },
          h('span', { className: 'wb-ddValue' }, current ? current.label : placeholder),
          h('span', { className: 'wb-ddChev' }),
        ),
        h(
          'div',
          { className: 'wb-ddBody' },
          list.length === 0
            ? h('div', { className: 'wb-ddGroupLabel' }, empty)
            : groups
              ? groups.map((group) =>
                  h(
                    'div',
                    { key: `g-${group.label}` },
                    h('div', { className: 'wb-ddGroupLabel' }, group.label),
                    ...(group.items ?? []).map(renderOption),
                  ),
                )
              : options.map(renderOption),
        ),
      )
    }

    function Fold(props) {
      return h(
        'details',
        { className: `wb-dd wb-details${props.className ? ` ${props.className}` : ''}`, style: props.style },
        h('summary', { className: 'wb-ddHead' }, h('span', { className: 'wb-ddValue' }, props.summary), h('span', { className: 'wb-ddChev' })),
        h('div', { className: 'wb-ddBody' }, props.children),
      )
    }

    /** 默认展开、可用户折叠的卡片；用于执行区顶部的专家增强。 */
    function FoldCard(props) {
      const [open, setOpen] = React.useState(props.defaultOpen !== false)
      if (props.bare) {
        return h('div', { className: 'wb-bareSection', style: props.style }, props.children)
      }
      return h(
        'details',
        {
          className: `wb-dd wb-details card${props.className ? ` ${props.className}` : ''}`,
          style: props.style,
          open,
          onToggle: (event) => setOpen(Boolean(event.currentTarget.open)),
        },
        h(
          'summary',
          { className: 'wb-ddHead' },
          h('span', { className: 'wb-ddValue' }, props.summary),
          h('span', { className: 'wb-ddChev' }),
        ),
        h('div', { className: 'wb-ddBody' }, props.children),
      )
    }

