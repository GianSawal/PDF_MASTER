# Backend

Runs jobs that a browser can't do well. So far: PDF compression, for the Compress tool, text recognition, for Make scans searchable, Office to PDF, adding or removing a PDF's password, and editing text in a PDF. All other tools work without it.

## Setup (Windows, once)

Requires Python 3.14 and MySQL 8.0 or newer.

```powershell
cd backend
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
copy .env.example .env      # then fill in SECRET_KEY and the database settings; never commit .env
```

Make a secret key with `python -c "import secrets; print(secrets.token_urlsafe(50))"`. Create the database once, in MySQL Workbench:

```sql
CREATE DATABASE pdf_toolkit CHARACTER SET utf8mb4;
```

For text recognition, install Tesseract 5 (free, Apache-2.0). The other tools work without it:

```powershell
winget install --id UB-Mannheim.TesseractOCR -e
```

For Office to PDF, install LibreOffice (free, MPL-2.0). These settings leave Word, Excel and PowerPoint files opening in Microsoft Office:

```powershell
winget install --id TheDocumentFoundation.LibreOffice -e --custom "REGISTER_NO_MSO_TYPES=1 REGISTER_ALL_MSO_TYPES=0 CREATEDESKTOPLINK=0 QUICKSTART=0"
```

If they aren't in their usual folders, set `TESSERACT_DIR` or `LIBREOFFICE_DIR` in `.env`. The language data is in `tessdata/`, so none needs to be downloaded.

Then double-click **Start PDF Toolkit.cmd** in the main folder. It runs `start.py`, which:

- builds the app if its source changed, and updates the database tables
- serves the app and the API with waitress at `http://127.0.0.1:8321`, reachable from this computer only
- runs the worker, and restarts it if it stops by itself. Closing the window stops everything

If MySQL is off, it keeps trying, and the other tools work meanwhile. If port 8321 is taken, run `.venv\Scripts\python start.py --port 8400`.

## Development

```powershell
.venv\Scripts\python manage.py migrate
.venv\Scripts\python manage.py runserver     # terminal 1: the API, http://localhost:8000/api/v1/info/
.venv\Scripts\python manage.py runworker     # terminal 2: processes jobs and deletes expired files
.venv\Scripts\python manage.py test          # uses a temporary test_pdf_toolkit database
```

`runserver` is for development only. The app's dev and preview servers pass `/api` on to it at `127.0.0.1:8000`.

## API

| Request | What it does |
| --- | --- |
| `GET /api/v1/info/` | Job kinds, size limit, how long files are kept, and whether a worker is running |
| `POST /api/v1/jobs/` | Uploads `file` with `kind=compress` (lossless) or `kind=shrink` (colour and grey pictures become 150 DPI JPEGs), or `kind=ocr` (makes scanned pages searchable; optional `pages`, like `1-3,5`), or `kind=office` (Word, Excel or PowerPoint to PDF). Needs an `Idempotency-Key` header (16–64 letters, digits or hyphens); repeating a key returns the same job |
| `GET /api/v1/jobs/` | This browser's latest 50 jobs |
| `GET /api/v1/jobs/<id>/` | State, sizes, and progress in percent for text recognition |
| `GET /api/v1/jobs/<id>/download/` | The result |
| `POST /api/v1/passwords/` | Adds or removes a password and answers with the PDF: `file`, `password` and `kind=protect` or `kind=unlock`. Needs an `X-Toolkit` header. Makes no job and works without MySQL or the worker |
| `POST /api/v1/text/` | With `file`: the lines of text on each page, as JSON. With `changes` (to lines) or `added` (new text) too: the new PDF, and notes about each in the `X-Notes` header. Needs an `X-Toolkit` header. Makes no job and works without MySQL or the worker |
| `DELETE /api/v1/jobs/<id>/` | Cancels the job, or deletes its files if it has ended |

Errors look like `{"error": {"code": "too_large", "message": "..."}}`.

## Privacy and safety

- MySQL holds job records only. Files are in `backend/data`, outside anything a web server serves. They expire after 24 hours, or
  earlier with `DELETE`. **The worker must be running for expired files to be deleted.** Downloads stop at expiry either way.
- File names are erased together with the files. Logs contain job IDs, never file names. Records are deleted after 30 days.
- PDF passwords, and the words typed in Edit text, are never written to disk, the database or the log. They reach the separate process through a pipe, not its command line. That file is deleted
  as soon as the answer is sent.
- Edit text puts letters from fonts installed on this computer into the PDF. Fonts whose licence forbids that are skipped.
- There are no accounts. A job belongs to the browser that uploaded it, through a private cookie.
- Office files are copied without outside links first, and LibreOffice runs with a throwaway profile, macros off and no working internet proxy.
- PDFs and Office files are opened only in a separate process, which gets none of the service's own passwords and is stopped after 5 minutes (1 hour for text recognition) or above 1.5 GB of memory.
  Its temporary files, including recognized text, stay in the job's folder and are deleted with it.
- **Not yet suitable for the open internet or shared office use.** The processing step is not fully sandboxed: on Windows it runs as the same user,
  with network access. Use a MySQL user limited to `pdf_toolkit` rather than `root`.

mysqlclient is licensed under GPL-2.0-or-later. waitress is ZPL-2.1. OCRmyPDF is MPL-2.0 and installs
fpdf2 and img2pdf (LGPL-3.0). fontTools is MIT. The other packages listed in `requirements.txt` are BSD-3-Clause, Apache-2.0 or MPL-2.0.
