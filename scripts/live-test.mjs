import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
const server = spawn('python3', ['-m', 'http.server', '4174', '--directory', 'dist'], { stdio: 'ignore' })
await new Promise((r) => setTimeout(r, 900))
const browser = await chromium.launch({
  executablePath: `${process.env.HOME}/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome`,
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
})
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
const errs = []
page.on('pageerror', (e) => errs.push(e.message))
await page.goto('http://localhost:4174/', { waitUntil: 'networkidle' })
await page.waitForTimeout(1200)
await page.evaluate(() => document.getElementById('verifier')?.scrollIntoView())
await page.waitForTimeout(600)
await page.getByRole('button', { name: /Live on-chain check/ }).click()
await page.waitForTimeout(900)
await page.screenshot({ path: 'screenshots-v2/d7-live-pending.png' })
await page.waitForTimeout(9000)
await page.screenshot({ path: 'screenshots-v2/d8-live-result.png' })
const verdict = await page.locator('#verifier').innerText()
console.log(verdict.slice(verdict.indexOf('PASS'), verdict.indexOf('PASS') + 600))
console.log('pageerrors:', errs.length ? errs : 'none')
await browser.close(); server.kill()
