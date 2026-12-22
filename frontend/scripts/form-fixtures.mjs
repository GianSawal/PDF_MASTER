// Synthetic PDF forms, shared by make-fixtures.mjs and the unit tests.
import { degrees, PDFDocument, PDFHexString, PDFName, PDFString, StandardFonts } from 'pdf-lib'

/**
 * form.pdf: page 1 A4 with every field type; page 2 A4 /Rotate 90 with a crop box and a turned text field.
 * Includes what pdf-lib alone gets wrong: options whose saved value differs from the label, two checkboxes
 * sharing one name, a hidden field, and a filled field without a drawn appearance.
 */
export async function formPdf() {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const form = doc.getForm()
  const page = doc.addPage([595.28, 841.89])
  const label = (text, y) => page.drawText(text, { x: 50, y, size: 10, font })
  page.drawText('Synthetic application form', { x: 50, y: 800, size: 14, font })
  // On the box itself, where Acrobat keeps it for a field with one box
  const tip = (field, text) => field.acroField.getWidgets()[0].dict.set(PDFName.of('TU'), PDFHexString.fromText(text))
  const text = (name, y, height = 20, width = 220) => {
    const f = form.createTextField(name)
    f.addToPage(page, { x: 200, y, width, height, borderWidth: 1 })
    return f
  }

  label('Full name (required)', 765)
  const name = text('applicant.name', 760)
  name.enableRequired()
  tip(name, 'Full name')
  label('Control code (6 max)', 735)
  text('code', 730).setMaxLength(6)
  label('TIN (one box per digit)', 705)
  const comb = text('tin', 700)
  comb.setMaxLength(9)
  comb.enableCombing()
  label('Remarks', 670)
  text('remarks', 620, 60).enableMultiline()
  label('Office (read-only)', 595)
  const office = text('office', 590)
  office.setText('Regional Office')
  office.enableReadOnly()

  label('I agree', 565)
  form.createCheckBox('agree').addToPage(page, { x: 200, y: 560, width: 16, height: 16 })
  label('Sex: F / M (required)', 535)
  const sex = form.createRadioGroup('sex')
  sex.enableRequired()
  sex.addOptionToPage('F', page, { x: 200, y: 530, width: 16, height: 16 })
  sex.addOptionToPage('M', page, { x: 240, y: 530, width: 16, height: 16 })

  // Dropdown whose saved values differ from the labels
  label('Region', 505)
  const region = form.createDropdown('region')
  region.setOptions(['Metro Manila', 'Ilocos', 'Bicol'])
  region.addToPage(page, { x: 200, y: 500, width: 220, height: 20, borderWidth: 1 })
  const pair = (value, shown) => doc.context.obj([PDFHexString.fromText(value), PDFHexString.fromText(shown)])
  region.acroField.dict.set(PDFName.of('Opt'), doc.context.obj([pair('NCR', 'Metro Manila'), pair('R1', 'Ilocos'), pair('R5', 'Bicol')]))
  label('Programs (several)', 470)
  const programs = form.createOptionList('programs')
  programs.setOptions(['Training', 'Placement', 'Livelihood'])
  programs.enableMultiselect()
  programs.addToPage(page, { x: 200, y: 430, width: 220, height: 55, borderWidth: 1 })

  // Two checkboxes sharing a name, on-states "Yes" and "No": ticking one clears the other
  label('First application? Yes / No', 405)
  const first = form.createCheckBox('first')
  first.addToPage(page, { x: 200, y: 400, width: 16, height: 16 })
  first.addToPage(page, { x: 240, y: 400, width: 16, height: 16 })
  const second = first.acroField.getWidgets()[1]
  for (const key of ['N', 'D']) {
    const states = second.dict.lookup(PDFName.of('AP')).lookup(PDFName.of(key))
    states.set(PDFName.of('No'), states.get(PDFName.of('Yes')))
    states.delete(PDFName.of('Yes'))
  }

  const hidden = text('internal', 370)
  hidden.setText('HIDDEN VALUE')
  hidden.acroField.getWidgets()[0].dict.set(PDFName.of('F'), doc.context.obj(2))
  label('Filled, no appearance', 345)
  text('prefilled', 340).setText('Already here')
  const button = form.createButton('reset')
  button.addToPage('Reset', page, { x: 200, y: 300, width: 80, height: 20 })

  const turned = doc.addPage([595.28, 841.89])
  turned.drawText('Page 2', { x: 100, y: 500, size: 12, font })
  turned.setRotation(degrees(90))
  turned.setCropBox(50, 60, 400, 500)
  const place = form.createTextField('place')
  place.addToPage(turned, { x: 250, y: 200, width: 200, height: 24, rotate: degrees(90) })
  tip(place, 'Place of work')

  form.updateFieldAppearances(font)
  // pdf-lib stored the size it drew the empty boxes with; make them "auto" (0) again, as form editors do
  for (const f of form.getFields()) {
    for (const d of [f.acroField, ...f.acroField.getWidgets()]) {
      const da = d.getDefaultAppearance()
      if (da) d.setDefaultAppearance(da.replace(/[\d.]+ Tf/, '0 Tf'))
    }
  }
  form.getTextField('prefilled').acroField.getWidgets()[0].dict.delete(PDFName.of('AP'))
  return doc.save({ updateFieldAppearances: false })
}

/** XFA form data. `fields`: also has ordinary fields (hybrid); without them only Adobe software shows the form. */
export async function xfaPdf(fields) {
  const doc = await PDFDocument.create()
  const page = doc.addPage([595.28, 841.89])
  if (fields) doc.getForm().createTextField('name').addToPage(page, { x: 50, y: 700, width: 200, height: 20 })
  else page.drawText('Please wait... If this message is not replaced, open the file in Adobe Reader.', { x: 50, y: 700, size: 10 })
  const xml = doc.context.register(doc.context.stream('<xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/"></xdp:xdp>'))
  const xfa = doc.context.obj([PDFString.of('xdp'), xml])
  const existing = doc.catalog.lookup(PDFName.of('AcroForm'))
  if (existing) existing.set(PDFName.of('XFA'), xfa)
  else doc.catalog.set(PDFName.of('AcroForm'), doc.context.obj({ Fields: [], XFA: xfa }))
  return doc.save({ updateFieldAppearances: false })
}
