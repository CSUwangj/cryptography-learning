import { createRoot } from 'react-dom/client'
import { ApolloClient, ApolloLink, InMemoryCache } from '@apollo/client'
import { ApolloProvider } from '@apollo/client/react'
import { OverlaysProvider } from '@blueprintjs/core'
import { BrowserRouter } from 'react-router-dom'
import { of } from 'rxjs'
import { Shell, i18n } from '../src/app'
import { CompletionRecordsPrototypePage } from './completionRecordsPrototypePage'
import enPrototype from './locales/en-US/completionPrototype.json' with { type: 'json' }
import zhPrototype from './locales/zh-CN/completionPrototype.json' with { type: 'json' }
import '../src/index.css'

i18n.addResourceBundle('en-US', 'completionPrototype', enPrototype, true, true)
i18n.addResourceBundle('zh-CN', 'completionPrototype', zhPrototype, true, true)

const params = new URLSearchParams(window.location.search)
const requestedLanguage = params.get('lang')
if (requestedLanguage) await i18n.changeLanguage(requestedLanguage)

const client = new ApolloClient({
  cache: new InMemoryCache(),
  link: new ApolloLink((operation) => {
    if (operation.operationName === 'LearningCatalog') {
      return of({ data: { learning: { lessonCategories: [] } } })
    }
    if (operation.operationName === 'Practices') {
      return of({ data: { practice: { labCategories: [] } } })
    }
    if (operation.operationName === 'LessonDocuments') {
      return of({ data: { lessonDocuments: null } })
    }
    throw new Error(`Unsupported prototype query: ${operation.operationName}`)
  }),
})

createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <OverlaysProvider>
      <ApolloProvider client={client}>
        <div className='app' style={{ height: '100%' }}>
          <Shell>
            <CompletionRecordsPrototypePage />
          </Shell>
        </div>
      </ApolloProvider>
    </OverlaysProvider>
  </BrowserRouter>,
)
