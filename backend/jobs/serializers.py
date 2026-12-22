from rest_framework import serializers

from .models import Job
from .services import PASSWORD_KINDS


class NewJob(serializers.Serializer):
    kind = serializers.ChoiceField(Job.Kind.choices)
    file = serializers.FileField(max_length=None)
    pages = serializers.RegexField(r'^\d{1,5}(-\d{1,5})?(,\d{1,5}(-\d{1,5})?)*$', max_length=1000, required=False)
    key = serializers.RegexField(r'^[A-Za-z0-9-]{16,64}$')

    def validate(self, data):
        if 'pages' in data and data['kind'] != Job.Kind.OCR:
            raise serializers.ValidationError('Pages can only be chosen for text recognition.')
        return data


class PasswordWork(serializers.Serializer):
    kind = serializers.ChoiceField(PASSWORD_KINDS)
    file = serializers.FileField(max_length=None)
    password = serializers.CharField(max_length=127, trim_whitespace=False)

    def validate_password(self, value):
        if len(value.encode()) > 127:  # PDF readers ignore the rest
            raise serializers.ValidationError('Too long.')
        return value

    def validate(self, data):
        password = data['password']
        if data['kind'] == 'protect' and (len(password) < 8 or password != password.strip() or not password.isprintable()):
            raise serializers.ValidationError('Use at least 8 characters, with no space at the start or end.')
        return data


class JobOut(serializers.ModelSerializer):
    class Meta:
        model = Job
        fields = ['id', 'kind', 'state', 'progress', 'cancel_requested', 'input_name', 'input_size', 'output_size', 'message', 'created_at', 'finished_at', 'expires_at']
