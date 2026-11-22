export type LabRole = 'ADMIN' | 'USER'

export interface LabUser {
  id: string
  username: string
  role: LabRole
}

export interface AccessTokenResponse {
  accessToken: string
  tokenType: 'Bearer'
  expiresInSeconds: 900
  user: LabUser
}

export interface Product {
  id: string
  sku: string
  name: string
  description: string
  unitPrice: string
  currency: 'USD'
  testData: boolean
}

export interface ProductPage {
  items: Product[]
  page: number
  size: number
  totalElements: number
  totalPages: number
}

export interface OrderItem {
  productId: string
  sku: string
  name: string
  quantity: number
  unitPrice: string
  lineTotal: string
  currency: 'USD'
}

export interface LabOrder {
  id: string
  userId: string
  status: 'CREATED'
  items: OrderItem[]
  totalAmount: string
  currency: 'USD'
  createdAt: string
}

export interface OrderPage {
  items: LabOrder[]
  page: number
  size: number
  totalElements: number
  totalPages: number
}

export interface ApiProblem {
  title?: string
  status?: number
  detail?: string
  code?: string
  correlationId?: string
}
