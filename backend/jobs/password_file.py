"""Adds or removes a PDF's password. Runs inside processors.py, which gets the password through a pipe: never in a command line, file or log."""
import sys
import unicodedata

import pikepdf


def password():
    return sys.stdin.buffer.read().decode('utf-8')


def is_locked(path, key):
    try:
        pikepdf.open(path, password=key).close()
        return False
    except pikepdf.PasswordError:
        return True


def protect(source, target, opened, check_pages):
    # The same form other PDF readers turn typed letters such as ñ into (part of the PDF standard's SASLprep)
    key = unicodedata.normalize('NFKC', password())
    with opened(source) as pdf:
        count = len(pdf.pages)
        pdf.save(target, encryption=pikepdf.Encryption(user=key, owner=key, R=6))  # AES-256
    check_pages(target, count, key)
    if not is_locked(target, ''):
        raise RuntimeError('the result opens without its password')
    return ''


def unlock(source, target, Refused, check_pages):
    typed = password()
    for key in dict.fromkeys((typed, unicodedata.normalize('NFKC', typed))):
        try:
            pdf = pikepdf.open(source, password=key)
            break
        except pikepdf.PasswordError:
            continue
        except pikepdf.PdfError as e:
            if 'encrypt' in str(e).lower():
                raise Refused("This PDF is locked in a way this tool can't open, for example with a certificate.") from None
            raise Refused("This PDF is damaged and can't be read.") from None
    else:
        if not is_locked(source, ''):
            raise Refused("This PDF opens without a password, but its owner restricted changes. Only the owner's password can remove that.")
        raise Refused("That password isn't right. Check capital letters and try again.")
    with pdf:
        if not pdf.is_encrypted:
            raise Refused("This PDF has no password, so there is nothing to remove.")
        count = len(pdf.pages)
        pdf.save(target, encryption=False)
    check_pages(target, count)
    if is_locked(target, ''):
        raise RuntimeError('the result still needs a password')
    return ''
