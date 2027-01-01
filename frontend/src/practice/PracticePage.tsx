import React, { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Card, H1 } from '@blueprintjs/core'
import { Route, Switch } from 'react-router-dom'
import styled from '@emotion/styled'
import { Div, navbarHeight } from 'ui'
import { SectionBreadcrumb, PublishedPage, publishedPagePatterns } from '../published_pages'
import { LAB_PATTERN, type LabRouteParams } from './routes'
import { LabPage } from './LabPage'
import { usePracticeCatalog } from './PracticeCatalog'

const Container = styled.div`
  min-height: calc(100vh - ${navbarHeight}px);
  display: flex;
  flex-direction: column;
`

const WelcomeContainer = styled(Div)`
  align-items: center;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-height: 100%;
  padding: 24px 28px;
  text-align: center;
  width: 100%;

  @media (max-width: 520px) {
    padding: 16px 12px;
  }
`

const WelcomeCard = styled(Card)`
  box-sizing: border-box;
  margin: 24px auto;
  max-width: 1000px;
  padding: 0;
  width: 100%;

  @media (max-width: 520px) {
    margin-block: 0;
  }
`

const ContentWrapper = styled(Div)`
  flex: 1 1 auto;
  display: flex;
  padding: 0;
  justify-content: space-around;
  overflow-y: auto;
`

const Welcome: React.FC = () => {
  const { t } = useTranslation()

  return <WelcomeCard><WelcomeContainer><SectionBreadcrumb destination="practice" trail={[t('nav.practice')]} />
    <div>
      <H1>{t('lab-welcome-title')}</H1>
      <p>{ t('lab-welcome') }</p>
    </div>
  </WelcomeContainer></WelcomeCard>
}

export const PracticePage: React.FC = () => {
  const { t } = useTranslation()
  const { pageTrail, pageStatus, selectedPage, prefs } = usePracticeCatalog()
  const trail = pageTrail ?? [t('nav.practice')]
  const title = trail.join(' > ')
  useEffect(() => {
    const previousTitle = document.title
    document.title = title
    return () => { document.title = previousTitle }
  }, [title])

  return <Container>
    <ContentWrapper>
      <Switch>
        <Route exact path={publishedPagePatterns.practice}>
          <PublishedPage destination="practice" trail={trail} status={pageStatus} page={selectedPage} prefs={prefs} />
        </Route>
        <Route exact path={LAB_PATTERN} render={({ match }) => (
          <LabPage key={(match.params as LabRouteParams).lab} />
        )} />
        <Route path='/practice' component={Welcome} />
      </Switch>
    </ContentWrapper>
  </Container>
}
