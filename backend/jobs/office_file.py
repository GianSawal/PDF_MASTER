"""Word, Excel and PowerPoint to PDF with LibreOffice. Runs inside processors.py.

Office files can hold macros, and links that are fetched when the file opens. LibreOffice blocks both in this mode; as a
second layer, the file is first copied without links to other files or websites (links people click stay), and LibreOffice
gets strict settings and no way to the internet.
"""
import os
import subprocess
import zipfile
from pathlib import Path
from xml.etree import ElementTree

import pikepdf

MAX_PARTS = 20_000
MAX_UNPACKED = 1024**3
TYPES = {
    'wordprocessingml.document.main+xml': ('docx', 'writer_pdf_Export'),
    'spreadsheetml.sheet.main+xml': ('xlsx', 'calc_pdf_Export'),
    'presentationml.presentation.main+xml': ('pptx', 'impress_pdf_Export'),
}
RELATIONS = 'http://schemas.openxmlformats.org/package/2006/relationships'
ElementTree.register_namespace('', RELATIONS)  # LibreOffice can't read the file with a prefix

# LibreOffice settings for a profile that is used once.
SETTINGS = [
    ('/org.openoffice.Office.Common/Security/Scripting', 'MacroSecurityLevel', 3),
    ('/org.openoffice.Office.Common/Security/Scripting', 'DisableMacrosExecution', 'true'),
    ('/org.openoffice.Office.Common/Security/Scripting', 'DisableActiveContent', 'true'),
    ('/org.openoffice.Office.Common/Security/Scripting', 'BlockUntrustedRefererLinks', 'true'),
    ('/org.openoffice.Office.Calc/Formula/Load', 'OOXMLRecalcMode', 1),  # show the values Excel saved
    ('/org.openoffice.Office.Calc/Content/Update', 'Link', 1),  # never
    ('/org.openoffice.Office.Writer/Content/Update', 'Link', 0),  # never
    ('/org.openoffice.Inet/Settings', 'ooInetProxyType', 2),  # a proxy that doesn't exist: nothing gets out
    ('/org.openoffice.Inet/Settings', 'ooInetHTTPProxyName', '127.0.0.1'),
    ('/org.openoffice.Inet/Settings', 'ooInetHTTPProxyPort', 9),
    ('/org.openoffice.Inet/Settings', 'ooInetHTTPSProxyName', '127.0.0.1'),
    ('/org.openoffice.Inet/Settings', 'ooInetHTTPSProxyPort', 9),
]


def without_links(data):
    """A relationships part without outside links, except the ones a person clicks."""
    root = ElementTree.fromstring(data)
    for item in root.findall(f'{{{RELATIONS}}}Relationship'):
        if item.get('TargetMode') == 'External' and not item.get('Type', '').endswith('/hyperlink'):
            root.remove(item)
    return ElementTree.tostring(root, encoding='UTF-8', xml_declaration=True)


def clean_copy(source, folder, Refused):
    broken = Refused("This file is damaged or isn't a Word, Excel or PowerPoint file.")
    try:
        with zipfile.ZipFile(source) as old:
            parts = old.infolist()
            if len(parts) > MAX_PARTS or sum(p.file_size for p in parts) > MAX_UNPACKED:
                raise Refused('This file is too large to convert once unpacked.')
            types = old.read('[Content_Types].xml')
            if b'macroEnabled' in types or b'vbaProject' in types:
                raise Refused('This file contains macros. Save it in Office as .docx, .xlsx or .pptx without macros, then try again.')
            kind = next((v for k, v in TYPES.items() if k.encode() in types), None)
            if not kind:
                raise broken
            tracked = kind[0] == 'docx' and any(tag in old.read(p) for p in parts if p.filename.startswith('word/') and p.filename.endswith('.xml') for tag in (b'<w:del ', b'<w:ins '))
            copy = folder / f'document.{kind[0]}'
            with zipfile.ZipFile(copy, 'w', zipfile.ZIP_DEFLATED, compresslevel=1) as new:
                for part in parts:
                    data = old.read(part)
                    if part.filename.endswith('.rels'):
                        data = without_links(data)
                    new.writestr(part.filename, data)
    except (zipfile.BadZipFile, KeyError, ElementTree.ParseError, NotImplementedError, RuntimeError, EOFError, OSError):
        raise broken from None
    return copy, kind[1], tracked


def to_pdf(source, target, Refused):
    folder = Path(target).parent
    copy, export, tracked = clean_copy(source, folder, Refused)
    profile = folder / 'profile'
    (profile / 'user').mkdir(parents=True, exist_ok=True)
    items = ''.join(f'<item oor:path="{path}"><prop oor:name="{name}" oor:op="fuse"><value>{value}</value></prop></item>' for path, name, value in SETTINGS)
    (profile / 'user' / 'registrymodifications.xcu').write_text(
        f'<?xml version="1.0" encoding="UTF-8"?>\n<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">{items}</oor:items>',
        encoding='utf-8',
    )
    made = copy.with_suffix('.pdf')
    # Time and memory limits, and cancelling, are up to runner.py, which stops LibreOffice too.
    subprocess.run(
        [os.environ['SOFFICE'], f'-env:UserInstallation={profile.as_uri()}', '--headless', '--norestore', '--nologo', '--nodefault', '--nolockcheck', '--convert-to', f'pdf:{export}', '--outdir', str(folder), str(copy)],
        stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    if not made.exists():
        raise Refused("LibreOffice couldn't convert this file. It may be damaged or empty.")
    with pikepdf.open(made) as pdf:
        count = len(pdf.pages)
    made.replace(target)
    message = f"Converted to {count} page{'' if count == 1 else 's'}."
    if tracked:
        message += ' Check before sharing: this document has tracked changes, and the PDF shows them, including deleted text. To leave them out, accept or reject them in Word first.'
    return message
