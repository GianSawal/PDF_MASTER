from rest_framework import serializers

from .models import Job


class NewJob(serializers.Serializer):
    kind = serializers.ChoiceField(Job.Kind.choices)
    file = serializers.FileField(max_length=None)
    key = serializers.RegexField(r'^[A-Za-z0-9-]{16,64}$')


class JobOut(serializers.ModelSerializer):
    class Meta:
        model = Job
        fields = ['id', 'kind', 'state', 'cancel_requested', 'input_name', 'input_size', 'output_size', 'message', 'created_at', 'finished_at', 'expires_at']
