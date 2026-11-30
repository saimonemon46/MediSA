import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('medisa_api', '0003_familymember_laborder_medicationlog_queuetoken'),
    ]

    operations = [
        migrations.AddField(
            model_name='appointment',
            name='family_member',
            field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name='appointments', to='medisa_api.familymember'),
        ),
        migrations.AddField(
            model_name='laborder',
            name='family_member',
            field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name='lab_orders', to='medisa_api.familymember'),
        ),
        migrations.AddField(
            model_name='medicationschedule',
            name='family_member',
            field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name='medications', to='medisa_api.familymember'),
        ),
        migrations.AddField(
            model_name='patientvital',
            name='family_member',
            field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name='vitals', to='medisa_api.familymember'),
        ),
        migrations.AddField(
            model_name='symptomsession',
            name='family_member',
            field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name='symptom_sessions', to='medisa_api.familymember'),
        ),
        migrations.AddField(
            model_name='triagereport',
            name='differential_diagnoses',
            field=models.JSONField(blank=True, default=list),
        ),
        migrations.AddField(
            model_name='triagereport',
            name='family_member',
            field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name='triage_reports', to='medisa_api.familymember'),
        ),
        migrations.AddField(
            model_name='triagereport',
            name='urgency_assessment',
            field=models.JSONField(blank=True, default=dict),
        ),
    ]
