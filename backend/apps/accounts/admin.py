from django.contrib import admin
from django.contrib.auth.admin import UserAdmin

from .models import Employee, Role, User

admin.site.register(User, UserAdmin)
admin.site.register(Employee)
admin.site.register(Role)
