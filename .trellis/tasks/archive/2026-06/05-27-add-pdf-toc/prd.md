# 为测试 PDF 新增目录

## Goal

为 `0527【测试用】《阳光》093期（2022 Q2）.pdf` 生成一个带 PDF outline/bookmarks 且可检索的副本，方便导入阅读平台后按目录跳转、搜索正文并做笔记。

## What I already know

- 原 PDF 位于仓库根目录，78 页，未加密。
- 原 PDF 已有印刷目录页（第 5 页），但 PDF outline 为空。
- 正文基本是扫描图片层，不能依赖文本层自动抽取标题。
- 需要通过 OCR 增加隐藏文本层，才能支持正文检索。

## Requirements

- 保持原 PDF 页面内容和页码不变。
- 根据第 5 页印刷目录新增层级书签。
- 通过 OCR 增加隐藏文本层，使常见正文关键词可检索。
- 输出一个新的 PDF，不覆盖原文件。
- 验证新 PDF 存在 outline，且主要目录目标页正确。

## Acceptance Criteria

- [x] 新 PDF 可打开且页数仍为 78 页。
- [x] 新 PDF 含有一级栏目书签和二级文章书签。
- [x] 书签目标页与印刷目录页一致。
- [x] OCR 后可检索正文关键词。

## Out of Scope

- 不重排页面或新增可见目录页。
- 不修改应用代码。

## Technical Notes

- 使用 `ocrmypdf` + `tesseract` 写入隐藏 OCR 文本层。
- 使用 `pypdf` 写入 outline。
- 使用 `PyMuPDF` 渲染页面缩略图和目录页做视觉检查。
- 输出路径：`output/pdf/0527【测试用】《阳光》093期（2022 Q2）_可检索带目录.pdf`。
