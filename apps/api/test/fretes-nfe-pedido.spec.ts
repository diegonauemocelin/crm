import { describe, expect, it } from 'vitest'
import { ecommerceOrderOf } from '../src/fretes/nfe'

describe('pedido da loja virtual nos dados adicionais da NF-e', () => {
  it('lê o número como o ERP escreve', () => {
    expect(ecommerceOrderOf('***PEDIDO ECOMMERCE 0012612935109*** ***MERCADO LIVRE***')).toBe('0012612935109')
    expect(ecommerceOrderOf('***REMESSA EM GARANTIA REFERENTE PEDIDO ECOMMERCE 0012610070626******NF DA PRIMEIRA COMPRA 148847')).toBe('0012610070626')
    expect(ecommerceOrderOf('Pedido e-commerce nº 123456 Vendedor: E-COMMERCE')).toBe('123456')
    expect(ecommerceOrderOf('Ped/OS: 60245 Vendedor: E-COMMERCE')).toBeNull()
    expect(ecommerceOrderOf(null)).toBeNull()
  })
})
