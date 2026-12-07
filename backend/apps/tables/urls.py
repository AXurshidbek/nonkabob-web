from rest_framework.routers import DefaultRouter

from . import views

router = DefaultRouter()
router.register("tables/areas", views.DiningAreaViewSet, basename="dining-area")
router.register("tables/tables", views.TableViewSet, basename="table")
router.register("reservations", views.ReservationViewSet, basename="reservation")
urlpatterns = router.urls
