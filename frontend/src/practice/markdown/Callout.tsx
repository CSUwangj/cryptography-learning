import React, { useState, type PropsWithChildren } from 'react'
import classNames from 'classnames'
import { Classes, H4, Icon, IconSize, type IconName, type Intent } from '@blueprintjs/core'
import styled from '@emotion/styled'
import { getIconName } from './getIconName'
import { applicationIcons } from 'ui'

const Container = styled.div`
  margin-top: 20px;
`

const Body = styled.div`
  margin-block-start: 8px;
`

const Button = styled.button`
  align-items: baseline;
  background: none;
  border: 0;
  color: inherit;
  cursor: pointer;
  display: flex;
  font: inherit;
  gap: 8px;
  justify-content: space-between;
  padding: 0;
  text-align: start;
  width: 100%;
`

type CalloutProps = {
  title: string
  intent: Intent
  icon?: IconName
}

export const Callout: React.FC<PropsWithChildren<CalloutProps>> = ({ title, intent, icon, children }) => {
  const iconName = getIconName(icon, intent)
  const [open, setOpen] = useState(false)
  const classes = classNames(
    Classes.CALLOUT,
    Classes.intentClass(intent),
    { [Classes.CALLOUT_ICON]: iconName != null },
  )
  return <Container className={classes}>
    {iconName && <Icon icon={iconName} size={IconSize.LARGE} aria-hidden />}
    <H4>
      <Button type="button" aria-expanded={open} onClick={() => setOpen((wasOpen) => !wasOpen)}>
        <span>{title}</span>
        <Icon icon={open ? applicationIcons.control.expanded : applicationIcons.control.collapsed} aria-hidden />
      </Button>
    </H4>
    {open && <Body>{children}</Body>}
  </Container>
}
