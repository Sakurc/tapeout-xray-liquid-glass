// Screenshot + interaction check for the liquid-glass draft.
// Usage: node scripts/shoot.mjs [outDir]
import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'

const out = process.argv[2] ?? 'screenshots-v2'
mkdirSync(out, { recursive: true })

const server = spawn('python3', ['-m', 'http.server', '4173', '--directory', 'dist'], { stdio: 'ignore' })
await new Promise((r) => setTimeout(r, 900))

const browser = await chromium.launch({
  executablePath: `${process.env.HOME}/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome`,
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
})

const errors = []
async function shoot(name, viewport, actions) {
  const page = await browser.newPage({ viewport })
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`${name}: ${m.text()}`)
  })
  page.on('pageerror', (e) => errors.push(`${name}: PAGEERROR ${e.message}`))
  await page.goto('http://localhost:4173/', { waitUntil: 'networkidle' })
  await page.waitForTimeout(1400) // let glass springs settle
  if (actions) await actions(page)
  await page.screenshot({ path: `${out}/${name}.png` })
  await page.close()
}

const scrollTo = (id) => async (page) => {
  await page.evaluate((i) => document.getElementById(i)?.scrollIntoView({ block: 'start' }), id)
  await page.waitForTimeout(900)
}

// Desktop 1440
await shoot('d1-hero', { width: 1440, height: 1000 })
await shoot('d2-verifier', { width: 1440, height: 1000 }, scrollTo('verifier'))
await shoot('d3-gatelab', { width: 1440, height: 1000 }, async (page) => {
  await scrollTo('simulator')(page)
  // flip both AND switches on -> AND = 1, truth-table row highlights
  const switches = page.locator('#simulator [role="switch"]')
  await switches.nth(0).click()
  await page.waitForTimeout(450)
  await switches.nth(1).click()
  await page.waitForTimeout(700)
})
await shoot('d4-deweb', { width: 1440, height: 1000 }, async (page) => {
  await scrollTo('deweb')(page)
  const input = page.locator('#deweb input')
  await input.click()
  await input.fill('tape')
  await page.waitForTimeout(700)
})
await shoot('d5-notes', { width: 1440, height: 1000 }, scrollTo('notes'))

// Mobile 390
await shoot('m1-hero', { width: 390, height: 844 })
await shoot('m2-verifier', { width: 390, height: 844 }, scrollTo('verifier'))
await shoot('m3-gatelab', { width: 390, height: 844 }, scrollTo('simulator'))

// Interaction proof: chip click re-verifies, nav tab click travels the lens,
// hover swells the glass button.
await shoot('d6-interact', { width: 1440, height: 1000 }, async (page) => {
  await scrollTo('verifier')(page)
  await page.getByRole('button', { name: '4339.0', exact: true }).click()
  await page.waitForTimeout(800)
  const verify = page.getByRole('button', { name: 'Verify', exact: true })
  const box = await verify.boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.waitForTimeout(600)
})
await shoot('m4-nav-notes', { width: 390, height: 844 }, async (page) => {
  await page.evaluate(() => document.getElementById('notes')?.scrollIntoView())
  await page.waitForTimeout(1200)
})

await browser.close()
server.kill()
console.log(errors.length ? `CONSOLE ERRORS:\n${errors.join('\n')}` : 'no console errors')
