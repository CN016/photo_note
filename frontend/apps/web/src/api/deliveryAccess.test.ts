import { expect, it } from 'vitest'
import { deliveryCodeHeaders } from './deliveryAccess'

it('未设访问码时不附带认证头，中文及空格按原始字节传输', () => {
  expect(deliveryCodeHeaders('')).toEqual({})
  const code = ' 观片 123 '
  const headers = deliveryCodeHeaders(code)
  expect(Object.keys(headers)).toEqual(['Authorization'])
  expect(headers.Authorization).toBe('DeliveryCode ' + Buffer.from(code).toString('base64'))
})
