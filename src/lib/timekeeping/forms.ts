// Time & Attendance — platform ids (sandbox org U142196, created 2026-12-01 through the gateway).
//
// Form aliases, field ids and option ids for the Time & Attendance forms. All of these forms hang off the Community
// record, like the Staffing Calendar forms, and carry an Employee ID text field to say whose row it is. Rows are read
// and written from the dashboard over /gql (see lib/scheduleWrite.ts for the pattern).

const f = (n: number): string => `1000101___${n}`
const o = (n: number): string => `1000013___${n}`

export const FORM = {
  device: '1000001__FID_timeDevice',
  policy: '1000001__FID_punchPolicy',
  settings: '1000001__FID_setupTimekeeping',
  holidays: '1000001__FID_setupHolidays',
  punch: '1000001__FID_punch',
  adjustment: '1000001__FID_punchAdjustment',
  exception: '1000001__FID_timeException',
  period: '1000001__FID_payPeriod',
  timecard: '1000001__FID_payTimecard',
  balance: '1000001__FID_timeBalance',
  export: '1000001__FID_payrollExport',
  payrollAdjustment: '1000001__FID_payrollAdjustment',
  agencyLine: '1000001__FID_agencyInvoiceLine',
  provider: '1000001__FID_payrollProvider',
  codeMap: '1000001__FID_payCodeMap',
  profile: '1000001__FID_exportProfile',
  apiClient: '1000001__FID_apiClient',
  webhook: '1000001__FID_webhookSubscription',
  /** The older HR form (daily clock rows on the staff record), not the pay timecards above. */
  hrTimecard: '1000001__FID_timecard',
}

export const FIELD = {
  device: { name: f(3759069), type: f(3759070), location: f(3759071), latitude: f(3759072), longitude: f(3759073), active: f(3759074) },
  policy: {
    name: f(3759089), position: f(3759090), employeeId: f(3759091), devices: f(3759092), lat: f(3759093), lng: f(3759094), radiusFeet: f(3759095),
    early: f(3759096), late: f(3759097), stayLate: f(3759098), breakAfterHours: f(3759099), breakMinutes: f(3759100), rounding: f(3759101), photoRequired: f(3759102),
  },
  settings: {
    weekStartsOn: f(3759075), periodDays: f(3759076), firstPeriodStart: f(3759077), weeklyOt: f(3759078), otMultiplier: f(3759079),
    dailyOtOn: f(3759080), dailyOtHours: f(3759081), dtOn: f(3759082), dtHours: f(3759083), dtMultiplier: f(3759084),
    breakAfterHours: f(3759085), breakMinutes: f(3759086), autoDeductBreak: f(3759087), rounding: f(3759088),
    early: f(3759109), late: f(3759110), stayLate: f(3759111), matchWindow: f(3759112), noShow: f(3759113), missedOut: f(3759114),
    offlineGap: f(3759115), maxShift: f(3759116), eveningStart: f(3759117), eveningEnd: f(3759118), nightStart: f(3759119), nightEnd: f(3759120),
    paidHolidayHours: f(3759121), approvalDeadlineDays: f(3759122), sickAccrual: f(3759123), ptoAccrual: f(3759124),
  },
  holiday: { name: f(3759125), date: f(3759126), multiplier: f(3759127) },
  punch: {
    employeeName: f(3759103), employeeId: f(3759104), type: f(3759105), recordedAt: f(3759106), deviceId: f(3759107), deviceTime: f(3759108),
    latitude: f(3759129), longitude: f(3759130), inside: f(3759131), photoRef: f(3759132), photoScore: f(3759133), shiftId: f(3759134), offline: f(3759135),
  },
  adjustment: {
    employeeName: f(3759136), employeeId: f(3759137), punchId: f(3759138), kind: f(3759139), newType: f(3759140), oldValue: f(3759141), newValue: f(3759142),
    newTime: f(3759143), reason: f(3759144), requestedBy: f(3759145), requestedVia: f(3759146), requestedAt: f(3759147), status: f(3759148),
    approvedBy: f(3759149), signatureId: f(3759150), decidedAt: f(3759151),
  },
  exception: {
    employeeName: f(3759128), employeeId: f(3759169), key: f(3759170), date: f(3759171), shiftId: f(3759172), type: f(3759173), details: f(3759174),
    status: f(3759175), resolution: f(3759176), resolvedBy: f(3759177), signatureId: f(3759178), resolvedAt: f(3759179), periodId: f(3759180),
  },
  period: { start: f(3759181), end: f(3759182), status: f(3759183), deadline: f(3759184), closedAt: f(3759185), closedBy: f(3759186), exportedAt: f(3759187) },
  timecard: {
    employeeName: f(3759152), employeeId: f(3759153), periodId: f(3759154), periodStart: f(3759155), status: f(3759156), isAgency: f(3759157),
    paidHours: f(3759158), grossPay: f(3759159), openExceptions: f(3759160), confirmedAt: f(3759161), confirmedSig: f(3759162),
    supBy: f(3759163), supAt: f(3759164), supSig: f(3759165), dirBy: f(3759166), dirAt: f(3759167), dirSig: f(3759168),
    reopened: f(3759229), totals: f(3759230), lines: f(3759231), changeLog: f(3759232),
  },
  balance: { employeeName: f(3759188), employeeId: f(3759189), balanceType: f(3759190), entryType: f(3759191), date: f(3759192), hours: f(3759193), periodId: f(3759194), note: f(3759195) },
  export: {
    periodId: f(3759196), version: f(3759197), fileName: f(3759198), checksum: f(3759199), rows: f(3759200), totalHours: f(3759201), totalAmount: f(3759202),
    reason: f(3759203), sentAt: f(3759204), sentBy: f(3759205), delivery: f(3759206), acknowledgedAt: f(3759207), snapshot: f(3759208), contents: f(3759209),
  },
  payrollAdjustment: {
    employeeName: f(3759210), employeeId: f(3759211), originalPeriod: f(3759212), targetPeriod: f(3759213), payCode: f(3759214), hours: f(3759215),
    amount: f(3759216), reason: f(3759217), createdBy: f(3759218), createdAt: f(3759219), exportId: f(3759220),
  },
  agencyLine: { agency: f(3759221), employeeName: f(3759222), employeeId: f(3759223), date: f(3759224), hours: f(3759225), rate: f(3759226), amount: f(3759227), confirmedBy: f(3759228), periodId: f(3759249) },
  provider: { name: f(3759233), method: f(3759234), auto: f(3759235), contactName: f(3759236), contactEmail: f(3759237), notes: f(3759238), active: f(3759239) },
  codeMap: { ourCode: f(3759240), earningCode: f(3759241), earningName: f(3759242), provider: f(3759243), active: f(3759244) },
  profile: {
    name: f(3759245), provider: f(3759246), format: f(3759247), granularity: f(3759248), valueType: f(3759269), columns: f(3759270), dateFormat: f(3759271),
    numberFormat: f(3759272), fileNamePattern: f(3759273), encoding: f(3759274), delimiter: f(3759275), headerRow: f(3759276), active: f(3759277),
  },
  apiClient: { name: f(3759250), clientId: f(3759251), secret: f(3759252), scopes: f(3759253), rateLimit: f(3759254), active: f(3759255), createdAt: f(3759256), lastUsed: f(3759257) },
  webhook: { name: f(3759278), url: f(3759279), events: f(3759280), secretHint: f(3759281), active: f(3759282), lastDeliveryAt: f(3759283), lastStatus: f(3759284), failures: f(3759285) },
}

export const OPTION = {
  punchType: { in: o(1314364), out: o(1314365), break_start: o(1314366), break_end: o(1314367) },
  exceptionType: {
    missed_in: o(1314368), missed_out: o(1314369), no_show: o(1314370), late: o(1314371), early_in: o(1314372), stayed_late: o(1314373),
    unscheduled: o(1314374), short_break: o(1314375), off_geofence: o(1314376), invalid_time: o(1314377), call_off: o(1314378),
  },
  exceptionStatus: { open: o(1314384), resolved: o(1314385) },
  resolution: {
    excused: o(1314386), adjusted: o(1314387), extra_time_approved: o(1314388), unscheduled_approved: o(1314389),
    attested: o(1314390), sick: o(1314391), unpaid: o(1314392), absent: o(1314393),
  },
  timecardStatus: { open: o(1314394), employee_confirmed: o(1314395), supervisor_approved: o(1314396), director_approved: o(1314397), exported: o(1314398) },
  periodStatus: { open: o(1314399), closed: o(1314400), exported: o(1314401) },
  exportMethod: { file: o(1314402), api_connector: o(1314403), pull_api: o(1314404) },
  delivery: { download: o(1314405), sftp: o(1314406), email_link: o(1314407), api_connector: o(1314408) },
  payCode: { REG: o(1314379), OT: o(1314380), DT: o(1314381), EVE: o(1314382), NIGHT: o(1314383), WKND: o(1314424), HOL: o(1314425), HOL_WORKED: o(1314426), SICK: o(1314427), PTO: o(1314428), BONUS: o(1314429) },
  deviceType: { kiosk: o(1314430), phone: o(1314431), web: o(1314432) },
  adjustmentKind: { change: o(1314433), add: o(1314434), void: o(1314435) },
  adjustmentStatus: { pending: o(1314409), approved: o(1314410), denied: o(1314411) },
  webhookEvent: { timecard_approved: o(1314412), ready_for_export: o(1314413), exported: o(1314414), employee_updated: o(1314415), employee_terminated: o(1314416) },
  fileFormat: { csv: o(1314436), xlsx: o(1314437), fixed: o(1314438) },
  granularity: { per_employee: o(1314439), per_day: o(1314440) },
  valueType: { hours: o(1314417), amounts: o(1314418), both: o(1314419) },
  balanceType: { pto: o(1314441), sick: o(1314442) },
  balanceEntry: { accrual: o(1314420), used: o(1314421), adjustment: o(1314422), carry_over: o(1314423), payout: o(1314444) },
  rounding: { none: o(1314443), six: o(1314464), fifteen: o(1314465) },
  /** Existing Day of Week list (Monday 1314030 ... Sunday 1314036). */
  dayOfWeek: { mon: o(1314030), tue: o(1314031), wed: o(1314032), thu: o(1314033), fri: o(1314034), sat: o(1314035), sun: o(1314036) },
}

/** The Community record the Time & Attendance setup and log rows hang off (same as the Staffing Calendar). */
export const COMMUNITY_RECORD_ID = '1000002___1154509'
