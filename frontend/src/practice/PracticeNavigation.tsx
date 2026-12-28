import React from 'react'
import { useTranslation } from 'react-i18next'
import { matchPath, useHistory, useLocation } from 'react-router-dom'
import { COMPLETION_PATTERN } from 'completion_board'
import { applicationIcons, CategoryItemNavigation } from 'ui'
import { usePracticeCatalog } from './PracticeCatalog'
import { labPath } from './routes'

type PracticeNavigationProps = { className?: string }

export const PracticeNavigation: React.FC<PracticeNavigationProps> = ({ className }) => {
  const { t } = useTranslation()
  const history = useHistory()
  const { pathname } = useLocation()
  const { categories, currentCategory, courseTrail, selectedPage, lab, loading, error, onMenuOpenChange } = usePracticeCatalog()
  const breadcrumb = courseTrail ?? [t('nav.practice')]
  if (lab) breadcrumb.push(currentCategory?.name ?? lab.category, currentCategory?.labs.find(({ id }) => id === lab.lab)?.name ?? lab.lab)
  if (matchPath(pathname, { exact: true, path: COMPLETION_PATTERN })) breadcrumb.push(t('nav.completion'))

  const categoryItems = categories.map(({ id, name, labs, pages }) => ({
    id, name, items: [
      ...labs.map((lab) => ({ name: lab.name, id: labPath({ category: id, lab: lab.id }) })),
      ...pages.map((page) => ({ name: page.name, id: page.path })),
    ],
  }))

  return <CategoryItemNavigation
    className={className}
    dataAttribute="practice"
    ariaLabel={t('practiceNavigation.label')}
    categoriesLabel={t('practiceNavigation.categories')}
    itemsLabel={t(categories.some(({ pages }) => pages.length) ? 'practiceNavigation.labsAndPages' : 'practiceNavigation.labs')}
    selectCategoryLabel={t('practiceNavigation.selectCategory')}
    loadingLabel={t('practiceNavigation.loading')}
    errorLabel={t('practiceNavigation.error')}
    categories={categoryItems}
    currentCategoryId={currentCategory?.id}
    currentItemId={lab ? labPath(lab) : selectedPage?.path}
    breadcrumb={breadcrumb}
    triggerIcon={applicationIcons.navigation.practice}
    loading={loading}
    error={error}
    action={{ icon: applicationIcons.action.completionRecords, label: t('nav.completion'), onClick: () => history.push('/completion') }}
    onOpenChange={onMenuOpenChange}
    onItemSelect={(_, path) => history.push(path)}
  />
}
