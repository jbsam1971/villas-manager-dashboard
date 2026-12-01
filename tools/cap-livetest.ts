// Pane-injected check of the full-paging reads (not part of the app bundle).
import { fetchRooms } from '../src/lib/rooms.ts'
import { fetchResidentBillings } from '../src/lib/billing.ts'
import { fetchResidentsToWatch } from '../src/lib/residentWarnings.ts'
import { fetchResidentProfile } from '../src/lib/residentProfile.ts'
import { fetchTodaysMedPass } from '../src/lib/emarData.ts'
import { gql } from '../src/lib/gql.ts'

Object.assign(window, { __cap: { fetchRooms, fetchResidentBillings, fetchResidentsToWatch, fetchResidentProfile, fetchTodaysMedPass, gql } })
