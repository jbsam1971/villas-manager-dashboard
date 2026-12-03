// Reports — every group and report, in the order they are listed. Add a report to its group's file and it appears here.

import { COMMUNITY_REPORTS } from './communityReports.ts'
import { MEDICATION_REPORTS } from './medicationReports.ts'
import { RESIDENT_REPORTS } from './residentReports.ts'
import { STAFF_REPORTS } from './staffReports.ts'
import type { GroupDef, ReportDef } from './types.ts'

export const REPORT_GROUPS: GroupDef[] = [STAFF_REPORTS, RESIDENT_REPORTS, MEDICATION_REPORTS, COMMUNITY_REPORTS]

export const findGroup = (id: string): GroupDef | undefined => REPORT_GROUPS.find((g) => g.id === id)

export function findReport(groupId: string, reportId: string): { group: GroupDef; def: ReportDef } | undefined {
  const group = findGroup(groupId)
  const def = group?.reports.find((r) => r.id === reportId)
  return group && def ? { group, def } : undefined
}
