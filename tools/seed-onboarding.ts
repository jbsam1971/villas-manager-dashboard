// Pane-injected seeding and checking for onboarding, documents and mobile phones (not part of the app bundle).
import { checklistToStart, completionPatch } from '../src/lib/onboarding.ts'
import { fetchEmployees } from '../src/lib/staff.ts'
import { addDocument, createOnboardingTasks, fetchDocuments, fetchOnboarding, markDocumentSigned, removeRow, saveMobilePhone, saveTaskStatus } from '../src/lib/staffOnboardingData.ts'

Object.assign(window, { __ob: { checklistToStart, completionPatch, fetchEmployees, addDocument, createOnboardingTasks, fetchDocuments, fetchOnboarding, markDocumentSigned, removeRow, saveMobilePhone, saveTaskStatus } })
