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


class Change(serializers.Serializer):
    page = serializers.IntegerField(min_value=0)
    line = serializers.IntegerField(min_value=0)
    was = serializers.CharField(max_length=5000)  # so a change can't land on another line
    text = serializers.CharField(max_length=1000, allow_blank=True)
    align = serializers.ChoiceField(['left', 'centre', 'right'])
    fit = serializers.BooleanField()

    def validate_text(self, value):
        value = value.replace('\u00a0', ' ')
        if not value.isprintable():
            raise serializers.ValidationError('One line of normal text only.')
        return value


class NewText(serializers.Serializer):
    id = serializers.RegexField(r'^[A-Za-z0-9-]{1,40}$')
    page = serializers.IntegerField(min_value=0)
    x = serializers.FloatField(min_value=-100_000, max_value=100_000)  # where the text starts, on its baseline, in PDF units
    y = serializers.FloatField(min_value=-100_000, max_value=100_000)
    text = serializers.CharField(max_length=1000)
    size = serializers.FloatField(min_value=4, max_value=200)
    family = serializers.ChoiceField(['arial', 'times', 'calibri', 'courier'])
    bold = serializers.BooleanField()
    color = serializers.RegexField(r'^#[0-9a-f]{6}$')

    validate_text = Change.validate_text


class TextWork(serializers.Serializer):
    file = serializers.FileField(max_length=None)
    changes = serializers.JSONField(required=False, binary=True)
    added = serializers.JSONField(required=False, binary=True)

    def several(self, kind, value):
        many = kind(data=value, many=True, allow_empty=False, max_length=300)
        many.is_valid(raise_exception=True)
        return many.validated_data

    def validate_changes(self, value):
        return self.several(Change, value)

    def validate_added(self, value):
        return self.several(NewText, value)


class JobOut(serializers.ModelSerializer):
    class Meta:
        model = Job
        fields = ['id', 'kind', 'state', 'progress', 'cancel_requested', 'input_name', 'input_size', 'output_size', 'message', 'created_at', 'finished_at', 'expires_at']
