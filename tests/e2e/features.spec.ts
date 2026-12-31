import { readFile } from 'node:fs/promises'
import ExcelJS from 'exceljs'
import { expect, ledger, nav, quickEntry, seed, test } from './fixtures'
import type { Page } from '@playwright/test'

test.beforeEach(async ({ page }) => { await page.goto('/') })

const upload = (page: Page, name: string, buffer: Buffer) =>
  page.locator('input[type=file]').setInputFiles({ name, mimeType: 'application/octet-stream', buffer })

async function download(page: Page, button: string) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: button }).click()])
  return { name: file.suggestedFilename(), data: await readFile(await file.path()) }
}

test('imports a CSV after review', async ({ page }) => {
  await nav(page, 'Import')
  await upload(page, 'bank.csv', Buffer.from('Date,Description,Amount,Category\n2026-12-01,Tea,25,Food\n2026-12-02,Gadget,500,Unknown\n,Grand total,525,'))
  await expect(page.getByRole('button', { name: 'Import 2 rows' })).toBeVisible()
  await page.getByRole('button', { name: 'Import 2 rows' }).click()
  await expect(page.getByText(/Complete each date, item, amount, and category/)).toBeVisible()
  await expect(page.locator('.import-row-invalid')).toHaveCount(1)
  await page.locator('.import-row-invalid select').nth(1).selectOption('Personal')
  await page.getByRole('button', { name: 'Import 2 rows' }).click()
  await expect(page.getByText('2 transactions imported (₹525).')).toBeVisible()
})

test('imports an Excel workbook and flags repeats', async ({ page }) => {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('Dec')
  sheet.addRow(['Date', 'Description', 'Amount', 'Category'])
  sheet.addRow(['2026-12-01', 'Tea', 25, 'Food'])
  sheet.addRow(['2026-12-01', 'Tea', 25, 'Food'])
  await nav(page, 'Import')
  await upload(page, 'a.xlsx', Buffer.from(await workbook.xlsx.writeBuffer()))
  await page.getByRole('button', { name: 'Import 2 rows' }).click()
  await expect(page.getByRole('dialog').getByRole('row', { name: /Also in this file.*Tea/ })).toBeVisible()
  await page.getByRole('button', { name: /All are new/ }).click()
  await expect(page.getByText(/2 transactions imported/)).toBeVisible()
})

test('can skip the duplicate rows of an import', async ({ page }) => {
  await seed(page, { occurred_on: '2026-12-01' })
  await page.reload()
  await nav(page, 'Import')
  await upload(page, 'bank.csv', Buffer.from('Date,Description,Amount,Category\n2026-12-01,Tea,25,Food\n2026-12-02,Bus,40,Travel'))
  await page.getByRole('button', { name: 'Import 2 rows' }).click()
  await page.getByRole('button', { name: 'Skip 1 duplicate(s)' }).click()
  await expect(page.getByText('1 transactions imported (₹40).')).toBeVisible()
})

test('will not import a row whose date does not exist', async ({ page }) => {
  await nav(page, 'Import')
  await upload(page, 'bank.csv', Buffer.from('Date,Description,Amount,Category\n31/02/2026,Tea,25,Food'))
  await page.getByRole('button', { name: 'Import 1 rows' }).click()
  await expect(page.locator('.import-row-invalid')).toHaveCount(1)
  await page.locator('.import-row-invalid input[type=date]').fill('2026-02-28')
  await page.getByRole('button', { name: 'Import 1 rows' }).click()
  await expect(page.getByText('1 transactions imported (₹25).')).toBeVisible()
})

test('reports an unreadable file', async ({ page }) => {
  await nav(page, 'Import')
  await upload(page, 'broken.xlsx', Buffer.from('not a workbook'))
  await expect(page.locator('.import-panel .error-text')).toBeVisible()
})

test('exports CSV, Excel and the text report', async ({ page }) => {
  await seed(page, { item: 'Tea, "hot"' })
  await page.reload()
  const report = await download(page, 'Download report')
  expect(report.data.toString()).toContain('Expenses: ₹25')
  await nav(page, 'Transactions')
  const csv = await download(page, 'CSV')
  expect(csv.data.toString()).toContain('"Tea, ""hot""","25","INR","expense","Food"')
  const excel = await download(page, 'Excel')
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(excel.data as unknown as ExcelJS.Buffer)
  expect(workbook.worksheets[0].getRow(2).getCell(2).value).toBe('Tea, "hot"')
})

test('an exported CSV can be imported back unchanged', async ({ page }) => {
  await seed(page, { item: 'Tea' }, { item: 'SIP', amount: 100, kind: 'investment', category: 'Investments' }, { item: 'Pay', amount: 900, kind: 'income', category: 'Salary' })
  await page.reload()
  await nav(page, 'Transactions')
  const csv = await download(page, 'CSV')
  await nav(page, 'Import')
  await upload(page, csv.name, csv.data)
  const rows = page.locator('.data-table tbody tr')
  await expect(rows).toHaveCount(3)
  const values = await rows.evaluateAll((elements) => elements.map((row) => {
    const [, item, amount] = [...row.querySelectorAll('input')].map((input) => input.value)
    const [kind, category] = [...row.querySelectorAll('select')].map((select) => select.value)
    return `${item}|${amount}|${kind}|${category}`
  }))
  expect(values.sort()).toEqual(['Pay|900|income|Salary', 'SIP|100|investment|Investments', 'Tea|25|expense|Food'])
})

test('categories: add and rename', async ({ page }) => {
  await seed(page, {})
  await page.reload()
  await nav(page, 'Settings')
  await page.getByPlaceholder('New category name').fill('Pets')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(page.getByText('Category added.')).toBeVisible()
  await page.getByRole('button', { name: 'Rename Food' }).click()
  await page.getByLabel('New category name').fill('Meals')
  await page.getByRole('button', { name: 'Rename', exact: true }).click()
  await expect(page.getByText(/Category renamed/)).toBeVisible()
  await nav(page, 'Transactions')
  await expect(ledger(page)).toContainText('Meals')
})

test('budgets and salary cycle persist, and overruns are reported', async ({ page }) => {
  await seed(page, { amount: 500 })
  await page.reload()
  await nav(page, 'Settings')
  await page.getByLabel('Budget amount (₹)').fill('100')
  await page.getByRole('button', { name: 'Save budget' }).click()
  await expect(page.getByText('Budget saved.')).toBeVisible()
  await page.getByLabel('Start day').selectOption('5')
  await expect(page.getByText('Salary cycle updated.')).toBeVisible()
  await page.reload()
  await nav(page, 'Settings')
  await expect(page.getByLabel('Start day')).toHaveValue('5')
  await nav(page, 'Analysis')
  await expect(page.getByText('Budget exceeded')).toBeVisible()
})

test('a phrase rule drives the next quick entry', async ({ page }) => {
  await nav(page, 'Rules & learning')
  await page.getByLabel('Phrase or keyword').fill('akka')
  await page.getByLabel('Item label').fill('Sister')
  await page.getByLabel('Category').selectOption('Gifts')
  await page.getByRole('button', { name: 'Save rule' }).click()
  await expect(page.getByText(/Keyword rule saved/)).toBeVisible()
  await nav(page, 'Overview')
  await quickEntry(page, 'akka 500')
  await expect(page.getByLabel('Item')).toHaveValue('Sister')
  await expect(page.getByLabel('Category')).toHaveValue('Gifts')
})

test('analysis renders charts, heatmap and pivot with filters', async ({ page }) => {
  await seed(page, {}, { item: 'Bus', category: 'Travel', amount: 75 })
  await page.reload()
  await nav(page, 'Analysis')
  await expect(page.locator('canvas').first()).toBeVisible()
  await expect(page.locator('.heatmap-month')).toHaveCount(1)
  await expect(page.locator('.pvtTable')).toBeVisible()
  await page.locator('.analysis-controls').getByRole('combobox', { name: 'Category' }).selectOption('Travel')
  await expect(page.locator('.category-legend')).toContainText('₹75')
  await expect(page.locator('.category-legend')).not.toContainText('Food')
})

test('ask your data answers from the ledger', async ({ page }) => {
  await seed(page, { amount: 120 })
  await page.reload()
  await page.getByPlaceholder(/How much did I spend/).fill('how much did I spend on food')
  await page.getByRole('button', { name: 'Ask' }).click()
  await expect(page.locator('.ask-answer')).toContainText('you spent ₹120 across 1 transactions')
})

test('deletes a category and moves its entries', async ({ page }) => {
  await seed(page, { item: 'Gadget', category: 'Gifts' })
  await page.reload()
  await nav(page, 'Settings')
  await expect(page.getByRole('button', { name: 'Delete Salary' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Delete Gifts' }).click()
  const dialog = page.getByRole('dialog', { name: 'Delete “Gifts”?' })
  await expect(dialog).toContainText('1 transaction(s) use it')
  await dialog.getByLabel('Move its transactions and rules to').selectOption('Personal')
  await dialog.getByRole('button', { name: 'Delete category' }).click()
  await expect(page.getByText('Category “Gifts” deleted.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Delete Gifts' })).toHaveCount(0)
  const { transactions } = await (await page.request.get('/api/transactions')).json()
  expect(transactions[0].category).toBe('Personal')
})

test('New entry in the sidebar opens the entry box from another page', async ({ page }) => {
  await page.goto('/')
  await nav(page, 'Settings')
  await page.getByRole('button', { name: 'New entry' }).click()
  await expect(page.getByLabel('Describe a transaction')).toBeFocused()
})
