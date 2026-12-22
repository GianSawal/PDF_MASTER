import interInline from '@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf?inline'
import { PDFBool, PDFDict, PDFDocument, PDFHexString, PDFName } from 'pdf-lib'
import { beforeAll, describe, expect, it } from 'vitest'
// @ts-expect-error plain JS, shared with the end-to-end fixtures
import { formPdf, xfaPdf } from '../../scripts/form-fixtures.mjs'
import { checkField, fillForm, formNotes, readFields, type FieldValue, type FormField } from './forms'

const INTER = new Uint8Array(await (await fetch(interInline)).arrayBuffer())
let FORM: Uint8Array
beforeAll(async () => {
  FORM = await formPdf()
})

async function open(bytes: Uint8Array) {
  const lib = await import('pdfjs-dist/legacy/build/pdf.mjs')
  return lib.getDocument({ data: bytes.slice(), verbosity: 0 }).promise
}
const fieldsOf = async (bytes: Uint8Array) => Object.fromEntries((await readFields(await open(bytes))).map((f) => [f.name, f])) as Record<string, FormField>
const valuesOf = async (bytes: Uint8Array) => Object.fromEntries(Object.values(await fieldsOf(bytes)).map((f) => [f.name, f.value]))
type Item = { str: string; x: number; y: number }
async function textOf(bytes: Uint8Array, page = 1): Promise<Item[]> {
  const p = await (await open(bytes)).getPage(page)
  return (await p.getTextContent()).items.flatMap((i) => ('str' in i && i.str.trim() ? [{ str: i.str, x: i.transform[4], y: i.transform[5] }] : []))
}
const joined = async (bytes: Uint8Array, page = 1) => (await textOf(bytes, page)).map((i) => i.str).join(' ')
const save = (values: Record<string, FieldValue>, flatten = false, src = FORM) => fillForm(src, values, { font: INTER, flatten })

const ALL: Record<string, FieldValue> = {
  'applicant.name': 'María Peña', code: 'AB-123', tin: '123456789', remarks: 'Line one\nBudget ₱1,500', agree: 'Yes', sex: 'M',
  region: 'R5', programs: ['Training', 'Livelihood'], first: 'No', place: 'Baguio City',
}

describe('readFields', () => {
  it('lists every visible field with its type, rules and position', async () => {
    const f = await fieldsOf(FORM)
    expect(Object.fromEntries(Object.values(f).map((x) => [x.name, x.kind]))).toEqual({
      'applicant.name': 'text', code: 'text', tin: 'text', remarks: 'text', office: 'text', agree: 'checkbox', sex: 'radio', region: 'dropdown',
      programs: 'list', first: 'checkbox', prefilled: 'text', reset: 'unsupported', place: 'text',
    }) // and not "internal", which is hidden
    expect(f['applicant.name']).toMatchObject({ label: 'Full name', required: true, readOnly: false, value: '' })
    expect(f.code).toMatchObject({ label: 'code', maxLength: 6, comb: false })
    expect(f.tin).toMatchObject({ maxLength: 9, comb: true })
    expect(f.remarks.multiline).toBe(true)
    expect(f.office).toMatchObject({ readOnly: true, value: 'Regional Office' })
    expect(f.region.options).toEqual([{ value: 'NCR', label: 'Metro Manila' }, { value: 'R1', label: 'Ilocos' }, { value: 'R5', label: 'Bicol' }])
    expect(f.programs).toMatchObject({ multiSelect: true, value: [] })
    expect(f.sex.widgets.map((w) => w.on)).toEqual(['F', 'M'])
    expect(f.first.widgets.map((w) => w.on)).toEqual(['Yes', 'No'])
    // Page 2 is turned 90°: the field is wide as the viewer sees it
    const [w] = f.place.widgets
    expect(w.page).toBe(1)
    expect(w.rect.w).toBeGreaterThan(190)
    expect(w.rect.h).toBeLessThan(30)
  })
})

describe('checkField', () => {
  it('required is a warning; length, options and characters block', async () => {
    const f = await fieldsOf(FORM)
    expect(checkField(f['applicant.name'], ' ', INTER)).toMatchObject({ blocking: false })
    expect(checkField(f.sex, '', INTER)).toMatchObject({ blocking: false })
    expect(checkField(f.code, '1234567', INTER)).toMatchObject({ blocking: true, message: 'Use 6 characters or fewer. This has 7.' })
    expect(checkField(f.region, 'Bicol', INTER)).toMatchObject({ blocking: true }) // the label, not the value
    expect(checkField(f['applicant.name'], '漢', INTER)?.message).toContain('漢')
    for (const [name, value] of Object.entries(ALL)) expect(checkField(f[name], value, INTER), name).toBeNull()
    expect(checkField(f.code, '', INTER)).toBeNull()
  })
})

describe('fillForm, editable copy', () => {
  it('every field type survives save and reopen in pdf.js; other fields are untouched', async () => {
    const before = await valuesOf(FORM)
    const out = await save(ALL)
    expect(await valuesOf(out)).toEqual({ ...before, ...ALL })
    // Draws the label but stores the value; ₱ and ñ are drawn
    const again = await PDFDocument.load(out)
    expect(again.catalog.lookup(PDFName.of('AcroForm'), PDFDict).lookup(PDFName.of('DR'), PDFDict).lookup(PDFName.of('Font'), PDFDict).keys().length).toBeGreaterThanOrEqual(2)
  })

  it('switches only the chosen box, by /Opt value or state name, and draws it', async () => {
    const doc = await PDFDocument.load(FORM)
    // Values with spaces and accents live in /Opt, as Acrobat writes them
    doc.getForm().getCheckBox('first').acroField.dict.set(PDFName.of('Opt'), doc.context.obj([PDFHexString.fromText('Unang beses'), PDFHexString.fromText('Hindi – ñ')]))
    const src = await doc.save({ updateFieldAppearances: false })
    expect((await fieldsOf(src)).first.widgets.map((w) => w.on)).toEqual(['Unang beses', 'Hindi – ñ'])
    const states = async (values: Record<string, FieldValue>, name: 'first' | 'sex') => {
      const out = await PDFDocument.load(await save(values, false, src))
      return out.getForm().getField(name).acroField.getWidgets().map((w) => w.getAppearanceState() !== PDFName.of('Off'))
    }
    expect(await states({ first: 'Hindi – ñ' }, 'first')).toEqual([false, true])
    expect(await states({ first: 'Unang beses' }, 'first')).toEqual([true, false])
    expect(await states({ first: '' }, 'first')).toEqual([false, false])
    expect(await states({ sex: 'M' }, 'sex')).toEqual([false, true])
  })

  it('fields can be filled again and cleared', async () => {
    const out = await save({ 'applicant.name': '', remarks: '', agree: '', sex: '', region: '', programs: [], first: 'Yes' }, false, await save(ALL))
    expect(await valuesOf(out)).toMatchObject({ 'applicant.name': '', remarks: '', agree: '', sex: '', region: '', programs: [], first: 'Yes', code: 'AB-123' })
  })

  it('rich text fields and checkboxes without drawn states can be filled and cleared', async () => {
    const doc = await PDFDocument.load(FORM)
    const code = doc.getForm().getTextField('code')
    code.enableRichFormatting()
    code.acroField.dict.set(PDFName.of('RV'), PDFHexString.fromText('<body>old</body>'))
    doc.getForm().getCheckBox('agree').acroField.getWidgets()[0].dict.delete(PDFName.of('AP'))
    const src = await doc.save({ updateFieldAppearances: false })
    expect((await fieldsOf(src)).agree.widgets[0].on).toBe('Yes')
    const out = await save({ code: 'X1', agree: 'Yes' }, false, src)
    expect(await valuesOf(out)).toMatchObject({ code: 'X1', agree: 'Yes' })
    expect(await valuesOf(await save({ code: '', agree: '' }, false, src))).toMatchObject({ code: '', agree: '' })
  })

  it('does not change the original bytes', async () => {
    const copy = FORM.slice()
    await save(ALL, true)
    expect(FORM).toEqual(copy)
  })
})

describe('fillForm, flattened copy', () => {
  it('has no fields left; values are page text, including one that had no appearance', async () => {
    const out = await save(ALL, true)
    expect(await valuesOf(out)).toEqual({})
    expect((await PDFDocument.load(out)).catalog.has(PDFName.of('AcroForm'))).toBe(false)
    const text = await joined(out)
    for (const s of ['María Peña', 'AB-123', 'Line one', 'Budget ₱1,500', 'Bicol', 'Training', 'Regional Office', 'Already here']) expect(text).toContain(s)
    expect(text).not.toContain('HIDDEN')
    expect(await joined(out, 2)).toContain('Baguio City')
  })

  it('hidden values are not left inside the file', async () => {
    const doc = await PDFDocument.load(await save({}, true))
    const all = [...doc.context.enumerateIndirectObjects()].map(([, o]) => String(o)).join('\n')
    expect(all).not.toMatch(/\/FT\b/)
  })

  it('text lands inside its field, also on the turned page', async () => {
    const f = await fieldsOf(FORM)
    const out = await save(ALL, true)
    for (const [name, page, text] of [['applicant.name', 1, 'María Peña'], ['region', 1, 'Bicol'], ['place', 2, 'Baguio City']] as const) {
      const item = (await textOf(out, page)).find((i) => i.str === text)!
      const { rect } = f[name].widgets[0]
      const [w, h] = page === 2 ? [rect.h, rect.w] : [rect.w, rect.h] // page space
      expect(Math.abs(item.x - rect.cx), `${name} x`).toBeLessThanOrEqual(w / 2)
      expect(Math.abs(item.y - rect.cy), `${name} y`).toBeLessThanOrEqual(h / 2)
    }
  })
})

describe('text size', () => {
  const LONG = Array.from({ length: 8 }, (_, i) => `Line ${i + 1} of the remarks, budget ₱${i},500`).join('\n')
  const linesIn = async (bytes: Uint8Array) => {
    const p = await (await open(bytes)).getPage(1)
    return (await p.getTextContent()).items.flatMap((i) => ('str' in i && /^Line \d/.test(i.str) ? [{ y: i.transform[5], size: Math.hypot(i.transform[2], i.transform[3]) }] : []))
  }
  const withSize = async (name: string, size: number) => {
    const doc = await PDFDocument.load(FORM)
    doc.getForm().getTextField(name).acroField.getWidgets().forEach((w) => w.setDefaultAppearance(`/Helv ${size} Tf 0 g`))
    return doc.save({ updateFieldAppearances: false })
  }

  it('multi-line: normal size for short text, and every line of long text stays inside the box', async () => {
    const short = await linesIn(await save({ remarks: 'Line 1' }, true))
    expect(short.map((l) => l.size)).toEqual([12])
    const { rect } = (await fieldsOf(FORM)).remarks.widgets[0]
    for (const src of [FORM, await withSize('remarks', 14)]) {
      const lines = await linesIn(await save({ remarks: LONG }, true, src))
      expect(lines).toHaveLength(8)
      for (const l of lines) {
        expect(l.y).toBeGreaterThan(rect.cy - rect.h / 2)
        expect(l.y + l.size * 0.7).toBeLessThan(rect.cy + rect.h / 2)
      }
    }
  })

  it('keeps the form\'s own size, unless one line is too wide', async () => {
    const src = await withSize('applicant.name', 9)
    expect(await linesIn(await save({ 'applicant.name': 'Line 1' }, true, src))).toMatchObject([{ size: 9 }])
    const [wide] = await linesIn(await save({ 'applicant.name': `Line 1 ${'long name '.repeat(6)}` }, true, src))
    expect(wide.size).toBeLessThan(9)
  })

  it('one-box-per-character text does not touch the box edges', async () => {
    const p = await (await open(await save({ tin: '123456789' }, true))).getPage(1)
    const digit = (await p.getTextContent()).items.find((i) => 'str' in i && i.str.startsWith('1'))
    expect(digit && 'str' in digit && Math.hypot(digit.transform[2], digit.transform[3])).toBeLessThan((await fieldsOf(FORM)).tin.widgets[0].rect.h * 0.8)
  })

  it('an "auto" field still adjusts when it is filled a second time', async () => {
    const again = await linesIn(await save({ remarks: LONG }, true, await save({ remarks: 'Line 1' })))
    expect(again).toEqual(await linesIn(await save({ remarks: LONG }, true)))
  })
})

it('NeedAppearances files are redrawn and the flag removed', async () => {
  const doc = await PDFDocument.load(FORM)
  doc.catalog.lookup(PDFName.of('AcroForm'), PDFDict).set(PDFName.of('NeedAppearances'), PDFBool.True)
  const out = await save({}, false, await doc.save({ updateFieldAppearances: false }))
  expect((await PDFDocument.load(out)).catalog.lookup(PDFName.of('AcroForm'), PDFDict).has(PDFName.of('NeedAppearances'))).toBe(false)
  expect((await valuesOf(out)).prefilled).toBe('Already here')
})

describe('formNotes', () => {
  it('blocks files without fields and XFA-only forms; warns otherwise', async () => {
    const xfaOnly = await readFields(await open(await xfaPdf(false)))
    expect(formNotes({ signed: false, xfa: true }, xfaOnly).blocked).toContain('XFA')
    expect(formNotes({ signed: false, xfa: false }, []).blocked).toContain('no fillable fields')
    const hybrid = await readFields(await open(await xfaPdf(true)))
    const n = formNotes({ signed: true, xfa: true }, hybrid)
    expect(n.blocked).toBeNull()
    expect(n.notes.join(' ')).toMatch(/no longer verify.*XFA.*calculations/)
    expect(formNotes({ signed: false, xfa: false }, Object.values(await fieldsOf(FORM))).notes[0]).toContain("1 field can't be filled")
  })

  it('filling a hybrid form drops the stale XFA copy', async () => {
    const out = await save({ name: 'Ana' }, false, await xfaPdf(true))
    expect((await PDFDocument.load(out)).catalog.lookup(PDFName.of('AcroForm'), PDFDict).has(PDFName.of('XFA'))).toBe(false)
    expect(await valuesOf(out)).toEqual({ name: 'Ana' })
  })
})
