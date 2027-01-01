import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { matchPath, useHistory, useLocation } from 'react-router-dom'
import { applicationIcons, CategoryItemNavigation } from 'ui'
import { categoryName, useLearningPlacement } from './publishedPagePlacement'
import type { LearningCategory } from './domain'

const LESSON_PATTERN = '/learning/:lessonId'

const lessonName = (lesson: LearningCategory['lessons'][number], unavailable: string): string =>
  lesson.title?.trim() || `${unavailable} (${lesson.id})`

type LearningNavigationProps = { className?: string }

export const LearningNavigation: React.FC<LearningNavigationProps> = ({ className }) => {
  const { t, i18n } = useTranslation()
  const history = useHistory()
  const location = useLocation()
  const [isOpen, setIsOpen] = useState(false)
  const lessonId = matchPath<{ lessonId: string }>(location.pathname, { exact: true, path: LESSON_PATTERN })?.params.lessonId
  const { catalog, categories, category, page, trail, pagesByCategory, request } = useLearningPlacement(isOpen || lessonId !== undefined)
  const lessonCategory = categories.find(category => category.lessons.some(lesson => lesson.id === lessonId))
  const currentLesson = lessonCategory?.lessons.find(lesson => lesson.id === lessonId)
  const unavailable = t('learning.titleUnavailable')
  const categoryItems = categories.map(category => ({
    id: category.id,
    name: categoryName(category, i18n.language),
    items: [
      ...category.lessons.map(lesson => ({ id: `/learning/${lesson.id}`, name: lessonName(lesson, unavailable) })),
      ...(pagesByCategory.get(category.id) ?? []).map(({ path, name }) => ({ id: path, name })),
    ],
  }))
  const breadcrumb = lessonCategory && currentLesson
    ? [...trail, categoryName(lessonCategory, i18n.language), lessonName(currentLesson, unavailable)]
    : trail

  return <CategoryItemNavigation
    className={className}
    dataAttribute="learning"
    ariaLabel={t('learningNavigation.label')}
    categoriesLabel={t('learningNavigation.categories')}
    itemsLabel={t(categories.some(({ id }) => pagesByCategory.has(id)) ? 'learningNavigation.lessonsAndPages' : 'learningNavigation.lessons')}
    selectCategoryLabel={t('learningNavigation.selectCategory')}
    loadingLabel={t('learningNavigation.loading')}
    errorLabel={t('learningNavigation.error')}
    categories={categoryItems}
    currentCategoryId={category?.id ?? lessonCategory?.id}
    currentItemId={page?.path ?? (currentLesson && `/learning/${currentLesson.id}`)}
    breadcrumb={breadcrumb}
    triggerIcon={applicationIcons.navigation.learning}
    loading={catalog.loading}
    error={catalog.error !== undefined}
    action={{ icon: applicationIcons.action.learningCatalog, label: t('learning.title'), onClick: () => history.push('/learning') }}
    onOpenChange={open => {
      setIsOpen(open)
      if (open) request()
    }}
    onItemSelect={(_, path) => {
      if (path !== page?.path) history.push(path)
    }}
  />
}
