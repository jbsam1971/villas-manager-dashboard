// Pane-injected check of the API admin reads and writes and of the handlers on real sandbox data (not part of the app bundle).
import { loadSandboxStore } from '../src/lib/timekeeping/api/adapters.ts'
import { generateCredentials } from '../src/lib/timekeeping/api/auth.ts'
import { handleApiRequest } from '../src/lib/timekeeping/api/handlers.ts'
import * as AD from '../src/lib/timekeeping/apiData.ts'
import { deleteRow } from '../src/lib/scheduleWrite.ts'

Object.assign(window, { __api: { loadSandboxStore, generateCredentials, handleApiRequest, AD, deleteRow } })
