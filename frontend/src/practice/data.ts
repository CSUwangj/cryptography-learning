import React, { useMemo } from 'react'
import { useQuery } from '@apollo/client/react'
import {
  LabDocument,
  PracticesDocument,
} from '../transport/generated/graphql'
import { useApolloData } from './useApolloData'
import type { LabDescription, PracticeMenuCategory } from './domain'
import { mapLabDescription, mapPracticeMenu } from './map'

type LabQueryVars = {
  categoryId: string
  labId: string
  language: string
}

/** Load Practice menu categories as local domain types. */
export function usePracticeMenu(language: string, enabled: boolean) {
  const { data, loading, error } = useQuery(PracticesDocument, { skip: !enabled })
  const categories = useMemo<PracticeMenuCategory[]>(() => data ? mapPracticeMenu(data, language) : [], [data, language])
  return { categories, loading, error: error !== undefined }
}

/** Load a Lab Description as a local domain type. */
export const useLabDescription = (
  variables: LabQueryVars,
  render: (lab: LabDescription) => React.ReactElement
): React.ReactElement =>
  useApolloData(useQuery(LabDocument, { variables }), (data) =>
    render(mapLabDescription(data))
  )
