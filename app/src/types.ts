export interface Seat {
  did: string
  controller: string
  limit: string
  advance: string
  reserved: string
  drawn: string
  saved: string
  deposits: number
  deposited: boolean
  repaid: boolean
  skipped: boolean
  exited: boolean
}

export interface Circle {
  id: number
  contribution: string
  interval_secs: number
  seats: Seat[]
  round: number
  cutoff: number
  savings_only: boolean
  pending: string
}

export interface Debt {
  debtor: number
  creditor: number
  amount: string
  overdue: boolean
}

export interface CircleView {
  circle: Circle
  debts: Debt[]
  finished: boolean
}

export interface SeatQuote {
  did: string
  address: string
  limit: string
  advance: string
  max_funding_risk: string
  approved: boolean
}

export interface ProposalView {
  proposal: {
    id: number
    proposer: string
    members: { did: string; address: string }[]
    limits: string[]
    contribution: string
    interval_secs: number
    expires: number
    digest: string
    approvals: boolean[]
    locked: boolean
  }
  seats: SeatQuote[]
}

export interface AccountView {
  did: string
  used: string
  cap: string
  available: string
  blocked: boolean
  claimable: string
  active_circles: number[]
}

export interface IdentityView {
  did: string
  address: string
  active: boolean
  kyc_level: number
}

export interface CustodyView {
  saved: string
  pending: string
  claimable: string
  total: string
  bank?: string
  surplus?: string
}

export interface Config {
  denom: string
  min_kyc_level: number
  borrow_cap: string
  max_active_circles: number
  max_seats: number
  min_interval_secs: number
  formation_secs: number
}
