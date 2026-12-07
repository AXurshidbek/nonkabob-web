from django.urls import path

from . import views

urlpatterns = [
    path("public/resolve-domain/", views.ResolveDomainView.as_view()),
    path("public/r/<slug:slug>/", views.RestaurantPublicView.as_view(), name="public-restaurant"),
    path("public/r/<slug:slug>/menu/", views.RestaurantMenuView.as_view(), name="public-menu"),
    path("public/r/<slug:slug>/orders/", views.WebsiteOrderView.as_view(), name="public-order"),
    path("public/r/<slug:slug>/orders/<uuid:public_id>/", views.WebsiteOrderStatusView.as_view(),
         name="public-order-status"),
    path("public/qr/<str:token>/", views.QRInfoView.as_view(), name="qr-info"),
    path("public/qr/<str:token>/join/", views.QRJoinView.as_view(), name="qr-join"),
    path("public/qr/<str:token>/menu/", views.QRMenuView.as_view(), name="qr-menu"),
    path("public/qr/<str:token>/orders/", views.QROrdersView.as_view(), name="qr-orders"),
    path("public/qr/<str:token>/bill/", views.QRBillView.as_view(), name="qr-bill"),
    path("public/qr/<str:token>/call/", views.QRCallWaiterView.as_view(), name="qr-call"),
]
