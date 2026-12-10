import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'
import { previewRoot, resolvePreviewPath } from '../../src/main/sessions/file-preview'

it('resolves encoded local paths and relative links from the previewed document', () => {
  const project = path.resolve('项目')
  const document = path.join(project, '资料', '说明.md')
  expect(resolvePreviewPath(project, '%E8%B5%84%E6%96%99/%E8%AF%B4%E6%98%8E.md')).toBe(document)
  expect(resolvePreviewPath(project, '下一份.pdf#page=2', document)).toBe(path.join(project, '资料', '下一份.pdf'))
  const hashed = path.join(project, '报告#1.md')
  expect(resolvePreviewPath(project, pathToFileURL(hashed).href)).toBe(hashed)
  expect(() => resolvePreviewPath(project, 'https://example.com/a.pdf')).toThrow('此链接不是本地文件')
})

it('previews dropped absolute files and links inside them without an open session', () => {
  const project = path.resolve('项目')
  const dropped = path.resolve('下载', '报告.md')
  expect(previewRoot(project, '说明.md')).toBe(project)
  expect(previewRoot(undefined, dropped)).toBe(path.dirname(dropped))
  expect(previewRoot(undefined, '附件.pdf', dropped)).toBe(path.dirname(dropped))
  expect(previewRoot(undefined, '说明.md')).toBeUndefined()
})

it.skipIf(process.platform !== 'win32')('resolves Codex Windows links against their own drive', () => {
  const project = 'D:\\workspace'
  const file = 'C:\\Users\\demo\\资料 文件\\课程结课作业_原话与要点对照.md'
  const href = '/C:/Users/demo/' + encodeURIComponent('资料 文件') + '/' + encodeURIComponent('课程结课作业_原话与要点对照.md')
  expect(resolvePreviewPath(project, href)).toBe(file)
  expect(resolvePreviewPath(project, file)).toBe(file)
})
