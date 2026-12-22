"""Settings come from backend/.env (see .env.example) or real environment variables, which win."""
import os
import shutil
from pathlib import Path

from django.core.exceptions import ImproperlyConfigured

BASE_DIR = Path(__file__).resolve().parent.parent

if (BASE_DIR / '.env').exists():
    for line in (BASE_DIR / '.env').read_text(encoding='utf-8').splitlines():
        if '=' in line and not line.lstrip().startswith('#'):
            key, value = line.split('=', 1)
            os.environ.setdefault(key.strip(), value.strip())


def required(name):
    value = os.environ.get(name)
    if not value:
        raise ImproperlyConfigured(f'{name} is not set. Add it to backend/.env (see .env.example).')
    return value


SECRET_KEY = required('SECRET_KEY')
DEBUG = os.environ.get('DEBUG') == '1'
HTTPS = os.environ.get('HTTPS') == '1'
ALLOWED_HOSTS = os.environ.get('ALLOWED_HOSTS', 'localhost,127.0.0.1').split(',')

INSTALLED_APPS = ['rest_framework', 'jobs']
MIDDLEWARE = [
    'django.middleware.security.SecurityMiddleware',
    'django.middleware.common.CommonMiddleware',  # refuses hosts outside ALLOWED_HOSTS, so another website can't pose as this one
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
]
APPEND_SLASH = False
ROOT_URLCONF = 'config.urls'
WSGI_APPLICATION = 'config.wsgi.application'
SECURE_REFERRER_POLICY = 'no-referrer'

DATABASES = {
    'default': {
        'ENGINE': 'django.db.backends.mysql',
        'HOST': required('DB_HOST'),
        'PORT': os.environ.get('DB_PORT', '3306'),
        'USER': required('DB_USER'),
        'PASSWORD': required('DB_PASSWORD'),
        'NAME': required('DB_NAME'),
        'OPTIONS': {'charset': 'utf8mb4', 'init_command': "SET sql_mode='STRICT_TRANS_TABLES'", 'connect_timeout': 5},
        'TEST': {'CHARSET': 'utf8mb4'},
    }
}
DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'
USE_TZ = True
TIME_ZONE = 'UTC'

REST_FRAMEWORK = {
    'DEFAULT_AUTHENTICATION_CLASSES': [],  # no accounts: files belong to a browser cookie (jobs/owner.py)
    'DEFAULT_PERMISSION_CLASSES': [],
    'UNAUTHENTICATED_USER': None,
    'DEFAULT_RENDERER_CLASSES': ['rest_framework.renderers.JSONRenderer'],
    'EXCEPTION_HANDLER': 'jobs.errors.handler',
    'DEFAULT_THROTTLE_RATES': {'upload': '30/min', 'text': '120/min'}  # changing text sends the file again after every change,
}

APP_DIR = BASE_DIR.parent / 'frontend' / 'dist'  # the built app; served by config/urls.py

# Files: outside any folder a web server serves
DATA_DIR = Path(os.environ.get('DATA_DIR') or BASE_DIR / 'data')
(DATA_DIR / 'uploads').mkdir(parents=True, exist_ok=True)
FILE_UPLOAD_TEMP_DIR = DATA_DIR / 'uploads'
FILE_UPLOAD_HANDLERS = ['django.core.files.uploadhandler.TemporaryFileUploadHandler']

MAX_FILE_BYTES = 200 * 1024 * 1024  # same as the browser tools
MIN_FREE_BYTES = 2 * 1024**3  # refuse uploads when the disk is nearly full
RETENTION_HOURS = 24
RECORD_DAYS = 30  # job records without file names
MAX_ACTIVE_JOBS = 5  # per browser
JOB_SECONDS = {'compress': 300, 'shrink': 300, 'ocr': 3600, 'office': 300, 'protect': 300, 'unlock': 300, 'read-text': 300, 'change-text': 300}
JOB_MEMORY_BYTES = 1536 * 1024**2
STALE_SECONDS = 60  # a running job without a heartbeat this long lost its worker
MAX_ATTEMPTS = 2

# Text recognition: Tesseract is a separate program. None when it isn't installed.
TESSERACT = shutil.which('tesseract', path=os.pathsep.join([os.environ.get('TESSERACT_DIR', r'C:\Program Files\Tesseract-OCR'), os.environ.get('PATH', '')]))
TESSDATA_DIR = BASE_DIR / 'tessdata'

# Office to PDF: LibreOffice is a separate program. None when it isn't installed.
SOFFICE = shutil.which('soffice', path=os.pathsep.join([os.environ.get('LIBREOFFICE_DIR', r'C:\Program Files\LibreOffice\program'), os.environ.get('PATH', '')]))

# Job IDs only, never file names
LOGGING = {
    'version': 1,
    'disable_existing_loggers': False,
    'formatters': {'plain': {'format': '{asctime} {levelname} {name} {message}', 'style': '{'}},
    'handlers': {'console': {'class': 'logging.StreamHandler', 'formatter': 'plain'}},
    'loggers': {'jobs': {'handlers': ['console'], 'level': 'INFO'}},
}
