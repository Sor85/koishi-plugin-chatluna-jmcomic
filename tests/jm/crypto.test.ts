// JM 加密工具和实体规则测试。
// 这些规则来自移动端 API，改错会直接导致请求失败或图片解密错误。

import { describe, expect, it } from 'vitest'
import { createTokenHeaders, md5Hex } from '../../src/jm/crypto'
import { createPhotoEntity } from '../../src/jm/entities'

describe('createTokenHeaders', () => {
  it('builds token and tokenparam', () => {
    const headers = createTokenHeaders(1700000000000)
    expect(headers.token).toBe(md5Hex('170000000000018comicAPP'))
    expect(headers.tokenparam).toBe('1700000000000,1.7.9')
  })
})

describe('photo split numbers', () => {
  it('uses zero split when photo id is below scramble id', () => {
    const photo = createPhotoEntity({
      id: 100,
      series: [],
      tags: '',
      name: 'p',
      images: ['00001.webp'],
      image_ids: ['00001'],
      addtime: '',
      series_id: '',
      is_favorite: false,
      liked: false,
      scramble_id: 0
    })

    expect(photo.getSplitNumbers(200)).toEqual([0])
  })
})
