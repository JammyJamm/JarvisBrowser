import { DEFAULT_AVAILABLE_FOODS } from "../../database/foodCatalogData.js";

(() => {
  const keys = {
    theme: "jarvis.dashboard.theme",
    bookmarks: "jarvis.dashboard.bookmarks",
    history: "jarvis.dashboard.history",
    tabs: "jarvis.dashboard.tabs",
    activeTab: "jarvis.dashboard.activeTab",
    hiddenCards: "jarvis.dashboard.hiddenCards",
    events: "jarvis.calendar.events",
    water: "jarvis.health.water",
    reminders: "jarvis.calendar.reminders",
    foodPlans: "jarvis.food.meals",
    produce: "jarvis.food.produce",
    sidebarCollapsed: "jarvis.dashboard.sidebarCollapsed",
    officeConfig: "jarvis.office.config",
    officeAttendance: "jarvis.office.attendance",
    financeAssets: "jarvis.finance.assets",
    financeTransactions: "jarvis.finance.transactions",
    financeBudgets: "jarvis.finance.budgets",
  };

  const FINANCE_ASSET_TYPES = ["Cash", "Gold", "Silver", "Funds", "Stocks"];
  const FINANCE_CATEGORIES = [
    "Housing",
    "Food",
    "Transport",
    "Utilities",
    "Health",
    "Shopping",
    "Other",
  ];

  const SAMPLE_BREAKFAST_RECIPES = [
    {
      name: "Banana & Curd Breakfast Bowl",
      ingredients: [
        { name: "Bananas", amount: "1 medium", proteinGrams: 1.3 },
        { name: "Curd", amount: "150 g", proteinGrams: 5.3 },
        { name: "Strawberries", amount: "50 g", proteinGrams: 0.3 },
      ],
      steps: ["Slice the banana and strawberries.", "Spoon curd into a bowl and top with fruit."],
    },
    {
      name: "Spinach & Tomato Egg Scramble",
      ingredients: [
        { name: "Eggs", amount: "2", proteinGrams: 12.6 },
        { name: "Spinach", amount: "30 g", proteinGrams: 0.9 },
        { name: "Tomatoes", amount: "100 g", proteinGrams: 0.9 },
      ],
      steps: ["Chop the tomatoes and wilt the spinach in a warm pan.", "Add beaten eggs and scramble until set."],
    },
    {
      name: "Mango Curd Smoothie Bowl",
      ingredients: [
        { name: "Mangoes", amount: "1 medium", proteinGrams: 1.4 },
        { name: "Curd", amount: "150 g", proteinGrams: 5.3 },
        { name: "Strawberries", amount: "50 g", proteinGrams: 0.3 },
      ],
      steps: ["Blend mango with curd until smooth.", "Pour into a bowl and add sliced strawberries."],
    },
    {
      name: "Paneer & Spinach Skillet",
      ingredients: [
        { name: "Paneer", amount: "100 g", proteinGrams: 18.3 },
        { name: "Spinach", amount: "30 g", proteinGrams: 0.9 },
        { name: "Tomatoes", amount: "100 g", proteinGrams: 0.9 },
      ],
      steps: ["Warm chopped tomatoes in a pan and add spinach.", "Fold in paneer and cook until heated through."],
    },
    {
      name: "Apple & Strawberry Curd Bowl",
      ingredients: [
        { name: "Apples", amount: "1 medium", proteinGrams: 0.5 },
        { name: "Strawberries", amount: "50 g", proteinGrams: 0.3 },
        { name: "Curd", amount: "150 g", proteinGrams: 5.3 },
      ],
      steps: ["Dice the apples and slice the strawberries.", "Serve the fruit over a bowl of curd."],
    },
    {
      name: "Broccoli & Egg Breakfast Skillet",
      ingredients: [
        { name: "Broccoli", amount: "100 g", proteinGrams: 2.8 },
        { name: "Eggs", amount: "2", proteinGrams: 12.6 },
        { name: "Tomatoes", amount: "100 g", proteinGrams: 0.9 },
      ],
      steps: ["Cook chopped broccoli and tomatoes in a pan until tender.", "Add beaten eggs and cook until set."],
    },
    {
      name: "Carrot Paneer Breakfast Hash",
      ingredients: [
        { name: "Carrots", amount: "1 medium", proteinGrams: 0.6 },
        { name: "Paneer", amount: "75 g", proteinGrams: 13.7 },
        { name: "Eggs", amount: "1", proteinGrams: 6.3 },
      ],
      steps: ["Grate the carrots and crumble the paneer.", "Cook together in a pan, then top with a cooked egg."],
    },
  ];

  const SAMPLE_DINNER_RECIPES = [
    {
      name: "Paneer, Spinach & Tomato Skillet",
      ingredients: [
        { name: "Paneer", amount: "100 g", proteinGrams: 18.3 },
        { name: "Spinach", amount: "50 g", proteinGrams: 1.5 },
        { name: "Tomatoes", amount: "100 g", proteinGrams: 0.9 },
      ],
      steps: [
        "Warm chopped tomatoes with your usual spices.",
        "Fold in spinach and paneer; cook until the spinach wilts and paneer is hot.",
      ],
    },
    {
      name: "Broccoli & Egg Dinner Bowl",
      ingredients: [
        { name: "Eggs", amount: "2", proteinGrams: 12.6 },
        { name: "Broccoli", amount: "150 g", proteinGrams: 4.2 },
        { name: "Tomatoes", amount: "100 g", proteinGrams: 0.9 },
      ],
      steps: [
        "Cook chopped broccoli and tomatoes in a pan until tender.",
        "Add beaten eggs and stir until fully cooked.",
      ],
    },
    {
      name: "Carrot Paneer Curry Bowl",
      ingredients: [
        { name: "Paneer", amount: "75 g", proteinGrams: 13.7 },
        { name: "Carrots", amount: "100 g", proteinGrams: 0.9 },
        { name: "Curd", amount: "100 g", proteinGrams: 3.5 },
      ],
      steps: [
        "Cook grated carrots with chopped tomatoes and your usual spices.",
        "Stir in paneer, then fold in curd off the heat.",
      ],
    },
    {
      name: "Spinach Tomato Egg Curry",
      ingredients: [
        { name: "Eggs", amount: "2", proteinGrams: 12.6 },
        { name: "Spinach", amount: "50 g", proteinGrams: 1.5 },
        { name: "Tomatoes", amount: "150 g", proteinGrams: 1.4 },
      ],
      steps: [
        "Cook chopped tomatoes until soft, then stir in spinach.",
        "Add beaten eggs and cook until set.",
      ],
    },
    {
      name: "Paneer & Broccoli Skillet",
      ingredients: [
        { name: "Paneer", amount: "100 g", proteinGrams: 18.3 },
        { name: "Broccoli", amount: "100 g", proteinGrams: 2.8 },
        { name: "Tomatoes", amount: "100 g", proteinGrams: 0.9 },
      ],
      steps: [
        "Cook broccoli and tomatoes until tender.",
        "Add paneer and warm through with your preferred seasoning.",
      ],
    },
    {
      name: "Egg & Carrot Veggie Pan",
      ingredients: [
        { name: "Eggs", amount: "2", proteinGrams: 12.6 },
        { name: "Carrots", amount: "100 g", proteinGrams: 0.9 },
        { name: "Broccoli", amount: "100 g", proteinGrams: 2.8 },
      ],
      steps: [
        "Cook sliced carrots and broccoli until tender.",
        "Pour in beaten eggs and cook, stirring, until set.",
      ],
    },
    {
      name: "Paneer & Spinach Curd Bowl",
      ingredients: [
        { name: "Paneer", amount: "75 g", proteinGrams: 13.7 },
        { name: "Spinach", amount: "30 g", proteinGrams: 0.9 },
        { name: "Curd", amount: "150 g", proteinGrams: 5.3 },
      ],
      steps: [
        "Warm paneer and spinach in a pan until the spinach wilts.",
        "Let it cool slightly, then serve with curd and seasoning.",
      ],
    },
  ];

  const SAMPLE_SNACK_RECIPES = [
    {
      name: "Apple & Curd Mini Bowl",
      ingredients: [
        { name: "Apples", amount: "1 medium", proteinGrams: 0.5 },
        { name: "Curd", amount: "100 g", proteinGrams: 3.5 },
        { name: "Strawberries", amount: "50 g", proteinGrams: 0.3 },
      ],
      steps: ["Dice the apple and slice the strawberries.", "Serve the fruit with curd in a small bowl."],
    },
    {
      name: "Strawberry Paneer Bites",
      ingredients: [
        { name: "Paneer", amount: "50 g", proteinGrams: 9.2 },
        { name: "Strawberries", amount: "50 g", proteinGrams: 0.3 },
      ],
      steps: ["Cut paneer into bite-sized cubes.", "Serve with sliced strawberries."],
    },
    {
      name: "Banana & Curd Snack Cup",
      ingredients: [
        { name: "Bananas", amount: "1 medium", proteinGrams: 1.3 },
        { name: "Curd", amount: "100 g", proteinGrams: 3.5 },
      ],
      steps: ["Slice the banana.", "Top a small bowl of curd with banana."],
    },
    {
      name: "Egg & Tomato Snack Cup",
      ingredients: [
        { name: "Eggs", amount: "1", proteinGrams: 6.3 },
        { name: "Tomatoes", amount: "50 g", proteinGrams: 0.5 },
      ],
      steps: ["Boil the egg until cooked through, then peel and quarter it.", "Serve with chopped tomato."],
    },
    {
      name: "Mango Curd Snack Bowl",
      ingredients: [
        { name: "Mangoes", amount: "1 medium", proteinGrams: 1.4 },
        { name: "Curd", amount: "100 g", proteinGrams: 3.5 },
      ],
      steps: ["Peel and dice the mango.", "Spoon curd into a bowl and add the mango."],
    },
    {
      name: "Carrot Paneer Snack Sticks",
      ingredients: [
        { name: "Carrots", amount: "100 g", proteinGrams: 0.9 },
        { name: "Paneer", amount: "50 g", proteinGrams: 9.2 },
      ],
      steps: ["Cut the carrot and paneer into sticks.", "Serve together as a quick snack."],
    },
    {
      name: "Broccoli Egg Bites",
      ingredients: [
        { name: "Broccoli", amount: "50 g", proteinGrams: 1.4 },
        { name: "Eggs", amount: "1", proteinGrams: 6.3 },
      ],
      steps: ["Steam or boil the broccoli until tender.", "Serve with a boiled egg cut into bites."],
    },
  ];

  const SAMPLE_MEAL_RECIPES = {
    breakfast: SAMPLE_BREAKFAST_RECIPES,
    snack: SAMPLE_SNACK_RECIPES,
    dinner: SAMPLE_DINNER_RECIPES,
  };

  const pages = new Set([
    "dashboard",
    "browser",
    "projects",
    "finance",
    "health",
    "calendar",
    "food",
    "agent",
    "architecture",
  ]);

  const load = (key, fallback) => {
    try {
      const value = localStorage.getItem(key);
      return value === null ? fallback : JSON.parse(value);
    } catch (error) {
      console.error(`Unable to read ${key} from local storage:`, error);
      return fallback;
    }
  };

  const save = (key, value) => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (error) {
      console.error(`Unable to save ${key} to local storage:`, error);
      return false;
    }
  };

  const validWebUrl = (value) => {
    try {
      const url = new URL(value);
      return url.protocol === "http:" || url.protocol === "https:";
    } catch {
      return false;
    }
  };

  const formatDateKey = (date) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  };

  function normalizeFoodQuantity(value, unit) {
    const quantity = Number(value);
    if (!Number.isFinite(quantity) || quantity <= 0) return null;
    if (unit === "count") return Math.max(1, Math.round(quantity));
    const kilograms = Number(quantity.toFixed(2));
    return kilograms > 0 ? kilograms : null;
  }

  function formatFoodQuantity(value) {
    return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
  }

  let currentLocationCoordinates = null;
  let savedHomeDestinationUnavailable = false;

  function getWeatherDescription(code) {
    if (code === 0) return { text: "Clear sky", icon: "sun" };
    if (code === 1) return { text: "Mostly clear", icon: "sun" };
    if (code === 2) return { text: "Partly cloudy", icon: "cloud" };
    if (code === 3) return { text: "Overcast", icon: "cloud" };
    if (code === 45 || code === 48) return { text: "Fog", icon: "align-center" };
    if ([51, 53, 55, 56, 57].includes(code)) {
      return { text: "Drizzle", icon: "cloud-drizzle" };
    }
    if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) {
      return { text: "Rain", icon: "cloud-rain" };
    }
    if ([71, 73, 75, 77, 85, 86].includes(code)) {
      return { text: "Snow", icon: "cloud-snow" };
    }
    if ([95, 96, 99].includes(code)) {
      return { text: "Thunderstorm", icon: "cloud-lightning" };
    }
    return { text: "Conditions unavailable", icon: "cloud" };
  }

  function getLocationLabel(place) {
    const address = place.address || {};
    const road =
      address.road ||
      address.pedestrian ||
      address.footway ||
      address.residential ||
      address.path ||
      address.cycleway;
    const street = road
      ? [address.house_number, road].filter(Boolean).join(" ")
      : "";
    const neighbourhood =
      address.neighbourhood || address.suburb || address.city_district;
    const city =
      address.city || address.town || address.village || address.municipality;
    const locality = [neighbourhood, city]
      .filter((name, index, names) => name && names.indexOf(name) === index)
      .join(", ");
    return (
      [street, locality].filter(Boolean).join(", ") ||
      place.displayName?.split(",").slice(0, 2).join(",") ||
      "Your current location"
    );
  }

  function getTrafficDestination() {
    const input = document.getElementById("trafficTo");
    const value = input.value.trim();
    return value === input.dataset.savedLabel
      ? input.dataset.savedDestination
      : value;
  }

  function isGoogleMapsShortLink(value) {
    try {
      const url = new URL(value);
      return (
        url.protocol === "https:" &&
        ["maps.app.goo.gl", "goo.gl"].includes(url.hostname)
      );
    } catch {
      return false;
    }
  }

  function updateTrafficFormState() {
    const destination = getTrafficDestination();
    const button = document.getElementById("trafficRouteButton");
    const status = document.getElementById("trafficStatus");
    button.disabled = !currentLocationCoordinates || !destination;

    if (!currentLocationCoordinates) {
      status.textContent = "Waiting for your current location…";
    } else if (!destination) {
      status.textContent = savedHomeDestinationUnavailable
        ? "Saved home link unavailable. Enter a destination to continue."
        : "Enter a destination to continue.";
    } else {
      status.textContent = "Ready. Google Maps will show live traffic for this route.";
    }
  }

  async function loadSavedHomeLocation() {
    const input = document.getElementById("trafficTo");
    if (window.electronAPI?.getSavedHomeLocation) {
      try {
        const savedHome = await window.electronAPI.getSavedHomeLocation();
        input.value = savedHome.label;
        input.dataset.savedLabel = savedHome.label;
        input.dataset.savedDestination = savedHome.destination;
        savedHomeDestinationUnavailable = false;
        updateTrafficFormState();
        return;
      } catch (error) {
        console.error("Unable to load the saved home link:", error);
      }
    }
    const localSaved = localStorage.getItem("jarvis.traffic.savedDestination");
    if (localSaved) {
      input.value = "Saved home";
      input.dataset.savedLabel = "Saved home";
      input.dataset.savedDestination = localSaved;
      savedHomeDestinationUnavailable = false;
    } else {
      input.placeholder = "Enter a destination";
      savedHomeDestinationUnavailable = true;
    }
    updateTrafficFormState();
  }

  async function showTrafficRoute(event) {
    event.preventDefault();
    let destination = getTrafficDestination();
    if (!currentLocationCoordinates || !destination) {
      updateTrafficFormState();
      return;
    }

    if (isGoogleMapsShortLink(destination)) {
      if (window.electronAPI?.resolveTrafficDestination) {
        const status = document.getElementById("trafficStatus");
        const button = document.getElementById("trafficRouteButton");
        status.textContent = "Resolving your saved home map pin…";
        button.disabled = true;
        try {
          destination = await window.electronAPI.resolveTrafficDestination(
            destination,
          );
          button.disabled = false;
        } catch (error) {
          console.error("Unable to resolve the saved home map pin:", error);
          status.textContent =
            "Google Maps couldn't resolve the saved pin on this network. Check DNS access or enter the full street address.";
          button.disabled = false;
          return;
        }
      }
    }

    const routeUrl = new URL("https://www.google.com/maps/dir/");
    routeUrl.search = new URLSearchParams({
      api: "1",
      origin: `${currentLocationCoordinates.latitude},${currentLocationCoordinates.longitude}`,
      destination,
      travelmode: "driving",
    });

    const status = document.getElementById("trafficStatus");
    status.textContent = "Opening Google Maps with live traffic…";
    try {
      setPage("browser");
      document.getElementById("url").value = routeUrl.href;
      await window.browserAPI.navigate(routeUrl.href);
    } catch (error) {
      console.error("Unable to open the live traffic route:", error);
      status.textContent = "Couldn't open the route in Browser. Please try again.";
      document.getElementById("trafficRouteButton").disabled = false;
    }
  }

  function formatForecastHour(time) {
    return new Intl.DateTimeFormat(undefined, {
      hour: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${time}:00Z`));
  }

  function renderHourlyForecast(hourly, currentTime) {
    const section = document.getElementById("climateHourlyForecast");
    const list = document.getElementById("climateHourlyList");
    section.hidden = true;
    list.replaceChildren();

    if (
      !hourly ||
      typeof currentTime !== "string" ||
      !Array.isArray(hourly.time) ||
      !Array.isArray(hourly.temperature_2m) ||
      !Array.isArray(hourly.precipitation_probability) ||
      !Array.isArray(hourly.weather_code)
    ) {
      return false;
    }

    const currentDate = currentTime.slice(0, 10);
    const currentHour = Number(currentTime.slice(11, 13));
    const forecasts = hourly.time
      .map((time, index) => ({
        time,
        temperature: hourly.temperature_2m[index],
        rainChance: hourly.precipitation_probability[index],
        weatherCode: hourly.weather_code[index],
      }))
      .filter(
        (forecast) =>
          typeof forecast.time === "string" &&
          forecast.time.slice(0, 10) === currentDate &&
          Number(forecast.time.slice(11, 13)) >= currentHour &&
          Number.isFinite(forecast.temperature) &&
          Number.isFinite(forecast.weatherCode),
      );
    if (!forecasts.length) return false;

    forecasts.forEach((forecast) => {
      const description = getWeatherDescription(forecast.weatherCode);
      const item = makeElement("div", "climate-hourly-item");
      item.setAttribute("role", "listitem");
      item.setAttribute(
        "aria-label",
        `${formatForecastHour(forecast.time)}, ${Math.round(forecast.temperature)} degrees, ${description.text}, rain chance ${
          Number.isFinite(forecast.rainChance)
            ? `${Math.round(forecast.rainChance)}%`
            : "unavailable"
        }`,
      );
      item.append(
        makeElement("span", "climate-hourly-time", formatForecastHour(forecast.time)),
        makeFeatherIcon(description.icon, "climate-hourly-icon feather-icon"),
        makeElement(
          "strong",
          "climate-hourly-temperature",
          `${Math.round(forecast.temperature)}°`,
        ),
        makeElement(
          "small",
          "climate-hourly-rain",
          `Rain ${Number.isFinite(forecast.rainChance) ? `${Math.round(forecast.rainChance)}%` : "—"}`,
        ),
      );
      list.append(item);
    });

    section.hidden = false;
    initializeFeatherIcons(section);
    return true;
  }

  async function loadLocalClimate(position) {
    const { latitude, longitude } = position.coords;
    currentLocationCoordinates = { latitude, longitude };
    const weatherUrl = new URL("https://api.open-meteo.com/v1/forecast");
    weatherUrl.search = new URLSearchParams({
      latitude: String(latitude),
      longitude: String(longitude),
      current: "temperature_2m,weather_code,rain,showers",
      hourly: "temperature_2m,precipitation_probability,weather_code",
      forecast_days: "1",
      timezone: "auto",
    });

    const reverseGeocodeFn =
      window.jarvisCore?.adapters?.geolocation?.reverseGeocode ||
      window.electronAPI?.reverseGeocode;
    const [weatherResult, placeResult] = await Promise.allSettled([
      fetch(weatherUrl),
      typeof reverseGeocodeFn === "function"
        ? reverseGeocodeFn(latitude, longitude)
        : Promise.reject(new Error("Reverse geocode unavailable.")),
    ]);
    if (weatherResult.status === "rejected") throw weatherResult.reason;
    const weatherResponse = weatherResult.value;
    if (!weatherResponse.ok) {
      throw new Error(`Weather service returned ${weatherResponse.status}.`);
    }
    const weather = await weatherResponse.json();
    const current = weather.current;
    if (
      !current ||
      !Number.isFinite(current.temperature_2m) ||
      !Number.isFinite(current.weather_code) ||
      !Number.isFinite(current.rain) ||
      !Number.isFinite(current.showers)
    ) {
      throw new Error("Weather service returned incomplete current conditions.");
    }

    let locationLabel = "Your current location";
    let placeUnavailable = false;
    if (placeResult.status === "fulfilled") {
      try {
        const place = placeResult.value;
        locationLabel = getLocationLabel(place);
      } catch (error) {
        placeUnavailable = true;
        console.error("Unable to read the nearby place name:", error);
      }
    } else {
      placeUnavailable = true;
      if (placeResult.status === "rejected") {
        console.error("Unable to look up the nearby place name:", placeResult.reason);
      } else {
        console.error("OpenStreetMap returned no usable street-level address.");
      }
    }
    document.getElementById("trafficFrom").value = locationLabel;
    updateTrafficFormState();

    const description = getWeatherDescription(current.weather_code);
    const isRaining =
      current.rain > 0 ||
      current.showers > 0 ||
      [51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99].includes(
        current.weather_code,
      );
    const hourlyUnavailable = !renderHourlyForecast(
      weather.hourly,
      current.time,
    );
    if (hourlyUnavailable) {
      console.error("Weather service returned no hourly forecast for today.");
    }
    document.getElementById("climateIcon").dataset.feather = description.icon;
    document.getElementById("climateTemperature").textContent =
      `${Math.round(current.temperature_2m)}°C`;
    document.getElementById("climateCondition").textContent = description.text;
    document.getElementById("climateLocation").textContent = locationLabel;
    const rainStatus = document.getElementById("climateRain");
    rainStatus.textContent = `Rain: ${isRaining ? "Yes" : "No"}`;
    rainStatus.classList.toggle("is-raining", isRaining);
    rainStatus.hidden = false;
    document.getElementById("climateOverview").hidden = false;
    document.getElementById("climateLocation").hidden = false;
    const statusMessages = [];
    if (placeUnavailable) {
      statusMessages.push("Nearby street name unavailable.");
    }
    if (hourlyUnavailable) {
      statusMessages.push("Hourly forecast unavailable.");
    }
    document.getElementById("climateStatus").textContent = statusMessages.length
      ? statusMessages.join(" ")
      : `Updated ${new Intl.DateTimeFormat(undefined, {
          hour: "numeric",
          minute: "2-digit",
        }).format(new Date())}.`;
    initializeFeatherIcons(document.getElementById("climateOverview"));
  }

  function requestCurrentClimate() {
    const button = document.getElementById("climateLocationButton");
    const status = document.getElementById("climateStatus");
    const trafficFrom = document.getElementById("trafficFrom");

    const nativeGeo = window.jarvisCore?.adapters?.geolocation;
    if (!nativeGeo && !navigator.geolocation) {
      status.textContent = "Location services are not available in this app.";
      currentLocationCoordinates = null;
      trafficFrom.value = "Location unavailable";
      updateTrafficFormState();
      return;
    }

    currentLocationCoordinates = null;
    trafficFrom.value = "Finding current location…";
    updateTrafficFormState();
    button.disabled = true;
    button.textContent = "Finding your location…";
    status.textContent = "Waiting for location permission…";

    const onSuccess = async (position) => {
      currentLocationCoordinates = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      };
      trafficFrom.value = "Current location";
      updateTrafficFormState();
      status.textContent = "Getting local weather…";
      try {
        await loadLocalClimate(position);
      } catch (error) {
        console.error("Unable to load local climate:", error);
        status.textContent =
          "Couldn't load local weather. Check your connection and try again.";
      } finally {
        button.disabled = false;
        button.textContent = "Refresh location";
      }
    };

    const onError = (error) => {
      console.error("Unable to read current location:", error);
      const messages = {
        1: "Location access was denied. Allow it in your app settings and try again.",
        2: "Your location is currently unavailable. Check your device location settings.",
        3: "Location lookup timed out. Please try again.",
      };
      status.textContent =
        messages[error?.code] || error?.message || "Couldn't get your location. Please try again.";
      currentLocationCoordinates = null;
      trafficFrom.value = "Location unavailable";
      updateTrafficFormState();
      button.disabled = false;
      button.textContent = "Retry location";
    };

    if (nativeGeo?.getCurrentPosition) {
      nativeGeo.getCurrentPosition().then(onSuccess).catch(onError);
      return;
    }

    navigator.geolocation.getCurrentPosition(onSuccess, onError, {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 20000,
    });
  }

  function updateTopbarDateTime() {
    const now = new Date();
    const compact = window.matchMedia("(max-width: 760px)").matches;
    const dateOptions = compact
      ? { weekday: "short", month: "short", day: "numeric" }
      : { weekday: "long", month: "long", day: "numeric", year: "numeric" };

    document.getElementById("todayDate").textContent =
      new Intl.DateTimeFormat(undefined, dateOptions).format(now);
    document.getElementById("todayTime").textContent =
      new Intl.DateTimeFormat(undefined, {
        hour: "numeric",
        minute: "2-digit",
      }).format(now);
  }

  const parseDateKey = (key) => {
    const [year, month, day] = key.split("-").map(Number);
    return new Date(year, month - 1, day);
  };

  const makeElement = (tag, className, text) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };

  function makeFeatherIcon(name, className = "feather-icon") {
    const icon = makeElement("span", className);
    icon.dataset.feather = name;
    icon.setAttribute("aria-hidden", "true");
    icon.style.setProperty("--feather-mask", `url("./icon/${name}.svg")`);
    return icon;
  }

  function initializeFeatherIcons(root = document) {
    root.querySelectorAll("[data-feather]").forEach((icon) => {
      icon.style.setProperty(
        "--feather-mask",
        `url("./icon/${icon.dataset.feather}.svg")`,
      );
    });
  }

  window.jarvisCreateIcon = makeFeatherIcon;

  const showEmpty = (container, message) => {
    container.replaceChildren(makeElement("div", "empty-state", message));
  };

  const formatFinanceAmount = (amount) =>
    new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: "USD",
    }).format(Number(amount) || 0);

  const makeFinanceId = () =>
    `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

  let financeKadansLoaded = false;
  let financeKadansLoading = null;
  let financeKadanSaving = false;
  let editingFinanceKadanId = null;

  function setFinanceKadanStatus(message, isError = false) {
    const status = document.getElementById("financeKadanStatus");
    status.textContent = message;
    status.classList.toggle("is-error", isError);
  }

  function renderFinanceKadans() {
    const list = document.getElementById("financeKadanList");
    list.replaceChildren();
    const total = store.financeKadans.reduce(
      (sum, kadan) => sum + Number(kadan.amount),
      0,
    );
    document.getElementById("financeKadanTotal").textContent =
      formatFinanceAmount(total);

    if (!store.financeKadans.length) {
      showEmpty(list, "No kadans yet. Add a username and amount to get started.");
      return;
    }

    [...store.financeKadans]
      .sort((a, b) => a.username.localeCompare(b.username))
      .forEach((kadan) => {
        const row = makeElement("div", "finance-kadan-row");
        const details = makeElement("span");
        details.append(
          makeElement("strong", "", kadan.username),
          makeElement("small", "", formatFinanceAmount(kadan.amount)),
        );
        const actions = makeElement("div", "finance-kadan-actions");
        const edit = makeElement("button", "finance-remove-button", "Edit");
        edit.type = "button";
        edit.dataset.financeKadanEdit = kadan.id;
        edit.setAttribute("aria-label", `Edit ${kadan.username} kadan`);
        const remove = makeElement("button", "finance-remove-button", "Delete");
        remove.type = "button";
        remove.dataset.financeKadanDelete = kadan.id;
        remove.setAttribute("aria-label", `Delete ${kadan.username} kadan`);
        actions.append(edit, remove);
        row.append(details, actions);
        list.append(row);
      });
  }

  async function loadFinanceKadans() {
    if (financeKadansLoaded || financeKadansLoading) return financeKadansLoading;
    setFinanceKadanStatus("Loading kadans from Firebase...");
    financeKadansLoading = window.financeKadanAPI.list()
      .then((kadans) => {
        store.financeKadans = kadans;
        financeKadansLoaded = true;
        renderFinanceKadans();
        setFinanceKadanStatus("Synced with Firebase.");
      })
      .catch((error) => {
        console.error("[Firebase] Unable to load finance kadans:", error);
        setFinanceKadanStatus(
          `Unable to load kadans: ${error.message || String(error)}`,
          true,
        );
      })
      .finally(() => {
        financeKadansLoading = null;
      });
    return financeKadansLoading;
  }

  function resetFinanceKadanForm() {
    const form = document.getElementById("financeKadanForm");
    form.reset();
    editingFinanceKadanId = null;
    form.querySelector('[type="submit"]').textContent = "Add kadan";
    document.getElementById("financeKadanCancel").hidden = true;
  }

  function renderFinance() {
    const now = new Date();
    const monthKey = formatDateKey(now).slice(0, 7);
    const monthTransactions = store.financeTransactions.filter((transaction) =>
      transaction.date.startsWith(monthKey),
    );
    const monthlyIncome = monthTransactions
      .filter((transaction) => transaction.type === "income")
      .reduce((total, transaction) => total + Number(transaction.amount), 0);
    const monthlySpending = monthTransactions
      .filter((transaction) => transaction.type === "expense")
      .reduce((total, transaction) => total + Number(transaction.amount), 0);
    const totalAssets = store.financeAssets.reduce(
      (total, asset) => total + Number(asset.value),
      0,
    );
    const categorySpending = monthTransactions
      .filter((transaction) => transaction.type === "expense")
      .reduce((totals, transaction) => {
        totals[transaction.category] =
          (totals[transaction.category] || 0) + Number(transaction.amount);
        return totals;
      }, {});
    const budgetRemaining = Object.entries(store.financeBudgets).reduce(
      (total, [category, limit]) =>
        total + Number(limit) - (categorySpending[category] || 0),
      0,
    );

    document.getElementById("financeTotalAssets").textContent =
      formatFinanceAmount(totalAssets);
    document.getElementById("financeMonthlyIncome").textContent =
      formatFinanceAmount(monthlyIncome);
    document.getElementById("financeMonthlySpending").textContent =
      formatFinanceAmount(monthlySpending);
    document.getElementById("financeBudgetRemaining").textContent =
      formatFinanceAmount(budgetRemaining);
    document.getElementById("financeBudgetRemaining").classList.toggle(
      "finance-over-budget",
      budgetRemaining < 0,
    );
    document.getElementById("financeBudgetMonth").textContent =
      new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(now);

    const assetGroups = document.getElementById("financeAssetGroups");
    assetGroups.replaceChildren();
    FINANCE_ASSET_TYPES.forEach((type) => {
      const assets = store.financeAssets.filter((asset) => asset.type === type);
      const group = makeElement("section", "finance-asset-group");
      const heading = makeElement("div", "finance-asset-heading");
      heading.append(
        makeElement("h4", "", type === "Cash" ? "Hard cash" : type),
        makeElement(
          "strong",
          "",
          formatFinanceAmount(
            assets.reduce((total, asset) => total + Number(asset.value), 0),
          ),
        ),
      );
      group.append(heading);
      if (!assets.length) {
        group.append(makeElement("p", "muted finance-empty", "No holdings added"));
      } else {
        assets.forEach((asset) => {
          const row = makeElement("div", "finance-asset-row");
          const details = makeElement("span", "");
          details.append(
            makeElement("strong", "", asset.name),
            makeElement("small", "", formatFinanceAmount(asset.value)),
          );
          const remove = makeElement("button", "finance-remove-button", "Remove");
          remove.type = "button";
          remove.dataset.financeAssetRemove = asset.id;
          remove.setAttribute("aria-label", `Remove ${asset.name}`);
          row.append(details, remove);
          group.append(row);
        });
      }
      assetGroups.append(group);
    });

    const budgetList = document.getElementById("financeBudgetList");
    budgetList.replaceChildren();
    const budgetCategories = Object.entries(store.financeBudgets);
    if (!budgetCategories.length) {
      showEmpty(budgetList, "Set a monthly limit to start planning your spending.");
    } else {
      budgetCategories.forEach(([category, limit]) => {
        const spent = categorySpending[category] || 0;
        const remaining = Number(limit) - spent;
        const row = makeElement(
          "div",
          `finance-budget-row${remaining < 0 ? " is-over-budget" : ""}`,
        );
        const label = makeElement("span", "", category);
        const amounts = makeElement("strong");
        amounts.append(
          document.createTextNode(formatFinanceAmount(spent)),
          makeElement("small", "", ` / ${formatFinanceAmount(limit)}`),
        );
        const progress = makeElement("div", "progress-track");
        const fill = makeElement("span");
        fill.style.width = `${Math.min(100, (spent / Number(limit)) * 100)}%`;
        progress.append(fill);
        const footer = makeElement(
          "small",
          "finance-budget-remaining",
          remaining < 0
            ? `${formatFinanceAmount(Math.abs(remaining))} over`
            : `${formatFinanceAmount(remaining)} left`,
        );
        const remove = makeElement("button", "finance-remove-button", "Remove");
        remove.type = "button";
        remove.dataset.financeBudgetRemove = category;
        remove.setAttribute("aria-label", `Remove ${category} budget`);
        row.append(label, amounts, progress, footer, remove);
        budgetList.append(row);
      });
    }

    const transactionList = document.getElementById("financeTransactionList");
    transactionList.replaceChildren();
    const recentTransactions = [...store.financeTransactions]
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 30);
    if (!recentTransactions.length) {
      showEmpty(transactionList, "No transactions yet. Add income or an expense to get started.");
    } else {
      recentTransactions.forEach((transaction) => {
        const row = makeElement("div", "transaction-row");
        const icon = makeFeatherIcon(
          transaction.type === "income" ? "trending-up" : "arrow-down-right",
          "transaction-icon feather-icon",
        );
        const details = makeElement("span");
        const date = parseDateKey(transaction.date);
        const dateText = new Intl.DateTimeFormat(undefined, {
          month: "short",
          day: "numeric",
          year: "numeric",
        }).format(date);
        details.append(
          makeElement("strong", "", transaction.description),
          makeElement("small", "", `${dateText} · ${transaction.category}`),
        );
        const amount = makeElement(
          "strong",
          transaction.type === "income" ? "positive" : "",
          `${transaction.type === "income" ? "+" : "−"}${formatFinanceAmount(transaction.amount)}`,
        );
        const remove = makeElement("button", "finance-remove-button", "Remove");
        remove.type = "button";
        remove.dataset.financeTransactionRemove = transaction.id;
        remove.setAttribute("aria-label", `Remove ${transaction.description}`);
        row.append(icon, details, amount, remove);
        transactionList.append(row);
      });
    }
    initializeFeatherIcons(document.getElementById("financePage"));
    renderFinanceKadans();
  }

  const store = {
    bookmarks: load(keys.bookmarks, []),
    history: load(keys.history, []),
    tabs: load(keys.tabs, []),
    hiddenCards: load(keys.hiddenCards, []),
    events: load(keys.events, []),
    activeTab: Number(load(keys.activeTab, 0)),
    cursor: new Date(),
    calendarView: "month",
    remindersEnabled: load(keys.reminders, false) === true,
    water: load(keys.water, {}),
    foodPlans: load(keys.foodPlans, {}),
    produce: load(keys.produce, []),
    officeConfig: load(keys.officeConfig, null),
    officeAttendance: load(keys.officeAttendance, {}),
    financeAssets: load(keys.financeAssets, []),
    financeTransactions: load(keys.financeTransactions, []),
    financeBudgets: load(keys.financeBudgets, {}),
    financeKadans: [],
  };
  let availableFoodItems = DEFAULT_AVAILABLE_FOODS;
  let foodCatalogLoading = false;
  let foodCatalogLoaded = false;

  if (!Array.isArray(store.bookmarks)) store.bookmarks = [];
  if (!Array.isArray(store.history)) store.history = [];
  if (!Array.isArray(store.tabs)) store.tabs = [];
  if (!Array.isArray(store.hiddenCards)) store.hiddenCards = [];
  if (!Array.isArray(store.events)) store.events = [];
  store.hiddenCards = store.hiddenCards.filter((key) =>
    [
      "shortcuts",
      "schedule",
      "finance",
      "health",
      "climate",
      "traffic",
      "recent",
      "bookmarks",
    ].includes(key),
  );
  store.bookmarks = store.bookmarks.filter(
    (item) => item && validWebUrl(item.url),
  );
  store.history = store.history.filter(
    (item) => item && validWebUrl(item.url),
  );
  store.events = store.events.filter(
    (event) =>
      event &&
      typeof event.title === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(event.date),
  );
  if (!store.water || typeof store.water !== "object") store.water = {};
  if (!store.foodPlans || typeof store.foodPlans !== "object" || Array.isArray(store.foodPlans)) {
    store.foodPlans = {};
  }
  if (!Array.isArray(store.produce)) store.produce = [];
  if (!store.officeAttendance || typeof store.officeAttendance !== "object" || Array.isArray(store.officeAttendance)) {
    store.officeAttendance = {};
  }
  if (!Array.isArray(store.financeAssets)) store.financeAssets = [];
  store.financeAssets = store.financeAssets.filter(
    (asset) =>
      asset &&
      typeof asset.id === "string" &&
      FINANCE_ASSET_TYPES.includes(asset.type) &&
      typeof asset.name === "string" &&
      Number.isFinite(Number(asset.value)) &&
      Number(asset.value) > 0,
  );
  if (!Array.isArray(store.financeTransactions)) store.financeTransactions = [];
  store.financeTransactions = store.financeTransactions.filter(
    (transaction) =>
      transaction &&
      typeof transaction.id === "string" &&
      typeof transaction.description === "string" &&
      (transaction.type === "income" || transaction.type === "expense") &&
      FINANCE_CATEGORIES.includes(transaction.category) &&
      Number.isFinite(Number(transaction.amount)) &&
      Number(transaction.amount) > 0 &&
      /^\d{4}-\d{2}-\d{2}$/.test(transaction.date),
  );
  if (!store.financeBudgets || typeof store.financeBudgets !== "object" || Array.isArray(store.financeBudgets)) {
    store.financeBudgets = {};
  }
  store.financeBudgets = Object.fromEntries(
    Object.entries(store.financeBudgets).filter(
      ([category, amount]) =>
        FINANCE_CATEGORIES.includes(category) &&
        Number.isFinite(Number(amount)) &&
        Number(amount) > 0,
    ),
  );

  const OFFICE_TARGETS = [510, 420]; // 8h 30m (510m), 7h 00m (420m)
  const DEFAULT_OFFICE_CONFIG = {
    officeNetworks: ["CS-B5F-AP"],
    defaultTargetMinutes: 510,
    autoStartOnOfficeNetwork: true,
  };

  function normalizeOfficeConfig(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const hasExplicit = Array.isArray(src.officeNetworks);
    const networks = [];
    const seenNetworks = new Set();
    for (const network of [
      ...DEFAULT_OFFICE_CONFIG.officeNetworks,
      ...(hasExplicit ? src.officeNetworks : []),
    ]) {
      const name = String(network || "").trim();
      const normalizedName = name.toLowerCase();
      if (name && !seenNetworks.has(normalizedName)) {
        networks.push(name);
        seenNetworks.add(normalizedName);
      }
    }
    return {
      officeNetworks: networks,
      defaultTargetMinutes: Number(src.defaultTargetMinutes) === 420 ? 420 : 510,
      autoStartOnOfficeNetwork: src.autoStartOnOfficeNetwork !== false,
    };
  }

  store.officeConfig = normalizeOfficeConfig(store.officeConfig);

  const officeState = {
    network: { connected: false, name: "", ssid: "", profile: "", identifiers: [] },
    activeDateKey: formatDateKey(new Date()),
    isRunning: false,
    manualPausedOnCurrentConnection: false,
    wasOnOfficeNetwork: false,
    lastTickMs: Date.now(),
    lastSyncMs: 0,
    firebaseStatus: "Syncing...",
    inspectDateKey: formatDateKey(new Date()),
    notifiedDateKey: "",
    fetchedRanges: new Set(),
  };

  function formatHMS(totalSeconds) {
    const secs = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    return [h, m, s].map((v) => String(v).padStart(2, "0")).join(":");
  }

  function formatHM(totalSeconds) {
    const secs = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const totalMinutes = Math.floor(secs / 60);
    const h = Math.floor(totalMinutes / 60);
    const m = totalMinutes % 60;
    return `${h}h ${String(m).padStart(2, "0")}m`;
  }

  function formatTargetShort(targetMinutes) {
    return Number(targetMinutes) === 420 ? "7h 00m" : "8h 30m";
  }

  function getTrackedOfficeSeconds(record, nowMs = Date.now()) {
    const targetSeconds = Math.max(0, Number(record.targetMinutes) || 0) * 60;
    const sessions = Array.isArray(record.sessions) ? record.sessions : [];
    const validSessions = sessions.filter((session) =>
      Number.isFinite(Date.parse(session.start)),
    );
    if (!validSessions.length) {
      return Math.min(
        targetSeconds,
        Math.max(0, Math.floor(Number(record.elapsedSeconds) || 0)),
      );
    }

    const elapsedSeconds = validSessions.reduce((total, session) => {
      const startMs = Date.parse(session.start);
      const endMs =
        session.active === true
          ? nowMs
          : Date.parse(session.end);
      const durationSeconds = Number.isFinite(endMs)
        ? Math.floor((endMs - startMs) / 1000)
        : Number(session.durationSeconds) || 0;
      return total + Math.max(0, Math.floor(durationSeconds));
    }, 0);
    return Math.min(targetSeconds, elapsedSeconds);
  }

  function getOfficeRecord(dateKey = formatDateKey(new Date())) {
    const existing = store.officeAttendance[dateKey];
    if (existing && typeof existing === "object") {
      return {
        date: dateKey,
        targetMinutes: Number(existing.targetMinutes) === 420 ? 420 : store.officeConfig.defaultTargetMinutes,
        elapsedSeconds: Math.max(0, Math.floor(Number(existing.elapsedSeconds) || 0)),
        networkName: String(existing.networkName || ""),
        firstCheckIn: String(existing.firstCheckIn || ""),
        lastCheckOut: String(existing.lastCheckOut || ""),
        sessions: Array.isArray(existing.sessions) ? existing.sessions : [],
      };
    }
    return {
      date: dateKey,
      targetMinutes: store.officeConfig.defaultTargetMinutes,
      elapsedSeconds: 0,
      networkName: "",
      firstCheckIn: "",
      lastCheckOut: "",
      sessions: [],
    };
  }

  function setOfficeRecord(dateKey, record) {
    const targetMinutes = Number(record.targetMinutes) === 420 ? 420 : 510;
    const elapsedSeconds = Math.max(0, Math.floor(Number(record.elapsedSeconds) || 0));
    const normalized = {
      date: dateKey,
      targetMinutes,
      elapsedSeconds,
      status: elapsedSeconds >= targetMinutes * 60 ? "completed" : elapsedSeconds > 0 ? "in_progress" : "not_started",
      networkName: String(record.networkName || ""),
      firstCheckIn: String(record.firstCheckIn || ""),
      lastCheckOut: String(record.lastCheckOut || ""),
      sessions: Array.isArray(record.sessions) ? record.sessions : [],
    };
    store.officeAttendance[dateKey] = normalized;
    save(keys.officeAttendance, store.officeAttendance);
    return normalized;
  }

  function matchesOfficeNetwork(networkInfo, officeNetworks = store.officeConfig.officeNetworks) {
    if (!networkInfo || !networkInfo.connected) return false;
    if (!Array.isArray(officeNetworks) || !officeNetworks.length) return false;
    const allowed = new Set(officeNetworks.map((n) => String(n || "").trim().toLowerCase()).filter(Boolean));
    const candidates = [
      networkInfo.name,
      networkInfo.ssid,
      networkInfo.profile,
      ...(Array.isArray(networkInfo.identifiers) ? networkInfo.identifiers : []),
    ]
      .map((v) => String(v || "").trim().toLowerCase())
      .filter(Boolean);
    return candidates.some((c) => allowed.has(c));
  }

  const OFFICE_API_BASE = window.aiState?.backendUrl || "http://127.0.0.1:9000";

  async function callOfficeApi(methodName, httpPath, httpMethod = "GET", body = null) {
    if (window.officeTimerAPI && typeof window.officeTimerAPI[methodName] === "function") {
      if (methodName === "saveDay") return await window.officeTimerAPI.saveDay(body.date, body);
      if (methodName === "getDay") return await window.officeTimerAPI.getDay(body);
      if (methodName === "getRange") return await window.officeTimerAPI.getRange(body.start, body.end);
      if (methodName === "saveConfig") return await window.officeTimerAPI.saveConfig(body);
      return await window.officeTimerAPI[methodName]();
    }
    if (!window.electronAPI) {
      return {
        success: false,
        error: "Office timer sync is only available in the desktop app.",
      };
    }
    try {
      const res = await fetch(`${OFFICE_API_BASE}${httpPath}`, {
        method: httpMethod,
        headers: { "Content-Type": "application/json" },
        body: httpMethod === "POST" ? JSON.stringify(body) : undefined,
      });
      return await res.json();
    } catch (err) {
      return { success: false, error: err.message };
    }
  }

  function updateFirebaseBadge(text) {
    officeState.firebaseStatus = text;
    const badge = document.getElementById("officeFirebaseStatus");
    if (badge) badge.textContent = text;
  }

  async function syncOfficeConfigToFirebase() {
    save(keys.officeConfig, store.officeConfig);
    updateFirebaseBadge("Saving config...");
    const res = await callOfficeApi("saveConfig", "/api/office-timer/config", "POST", store.officeConfig);
    updateFirebaseBadge(res?.success ? "FIREBASE SYNCED" : "LOCAL SAVED (OFFLINE)");
  }

  async function syncOfficeDayToFirebase(dateKey) {
    const record = getOfficeRecord(dateKey);
    save(keys.officeAttendance, store.officeAttendance);
    officeState.lastSyncMs = Date.now();
    updateFirebaseBadge("Syncing...");
    const res = await callOfficeApi("saveDay", "/api/office-timer/attendance", "POST", {
      ...record,
      date: dateKey,
    });
    updateFirebaseBadge(res?.success ? "FIREBASE SYNCED" : "LOCAL SAVED (OFFLINE)");
  }

  async function loadOfficeRangeFromFirebase(startKey, endKey, force = false) {
    const rangeKey = `${startKey}_${endKey}`;
    if (!force && officeState.fetchedRanges.has(rangeKey)) return;
    officeState.fetchedRanges.add(rangeKey);
    const res = await callOfficeApi(
      "getRange",
      `/api/office-timer/attendance?start=${encodeURIComponent(startKey)}&end=${encodeURIComponent(endKey)}`,
      "GET",
      { start: startKey, end: endKey },
    );
    if (res?.success && res.records) {
      const todayKey = formatDateKey(new Date());
      for (const [dateKey, remoteRec] of Object.entries(res.records)) {
        const localRec = store.officeAttendance[dateKey];
        if (dateKey === todayKey && localRec && localRec.elapsedSeconds > remoteRec.elapsedSeconds) {
          continue;
        }
        setOfficeRecord(dateKey, remoteRec);
      }
      renderCalendar();
      renderHomeSchedule();
      renderOfficeTimerUI();
    }
  }

  function formatTimeShort(date = new Date()) {
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }

  function startOfficeTimer(reason = "manual") {
    const todayKey = formatDateKey(new Date());
    officeState.activeDateKey = todayKey;
    const rec = getOfficeRecord(todayKey);
    const now = new Date();
    const nowIso = now.toISOString();
    const activeNetName = officeState.network.name || store.officeConfig.officeNetworks[0] || "Office";

    if (!officeState.isRunning) {
      if (rec.elapsedSeconds >= rec.targetMinutes * 60) {
        return;
      }
      officeState.isRunning = true;
      officeState.lastTickMs = Date.now();
      officeState.manualPausedOnCurrentConnection = false;
      if (!rec.firstCheckIn) rec.firstCheckIn = formatTimeShort(now);
      if (!rec.networkName) rec.networkName = activeNetName;
      rec.lastCheckOut = formatTimeShort(now);
      rec.sessions.push({
        network: activeNetName,
        start: nowIso,
        end: nowIso,
        durationSeconds: 0,
        active: true,
      });
      setOfficeRecord(todayKey, rec);
      syncOfficeDayToFirebase(todayKey);
    }
    renderOfficeTimerUI();
    renderCalendar();
    renderHomeSchedule();
  }

  function flushActiveSession(rec, active = officeState.isRunning) {
    const now = new Date();
    if (rec.sessions.length) {
      const last = rec.sessions[rec.sessions.length - 1];
      if (last && last.active) {
        last.end = now.toISOString();
        const sessionStartMs = Date.parse(last.start);
        if (Number.isFinite(sessionStartMs)) {
          last.durationSeconds = Math.max(
            Number(last.durationSeconds) || 0,
            Math.floor((now.getTime() - sessionStartMs) / 1000),
          );
        }
        last.active = active;
      }
    }
    if (!active) rec.lastCheckOut = formatTimeShort(now);
  }

  function pauseOfficeTimer(reason = "manual") {
    const todayKey = officeState.activeDateKey || formatDateKey(new Date());
    const rec = getOfficeRecord(todayKey);
    const nowMs = Date.now();
    flushActiveSession(rec, false);
    rec.elapsedSeconds = getTrackedOfficeSeconds(rec, nowMs);

    officeState.isRunning = false;
    officeState.lastTickMs = nowMs;
    if (reason === "manual") {
      officeState.manualPausedOnCurrentConnection = true;
    }
    setOfficeRecord(todayKey, rec);
    syncOfficeDayToFirebase(todayKey);
    renderOfficeTimerUI();
    renderCalendar();
    renderHomeSchedule();
  }

  function setOfficeDayTarget(minutes, dateKey = formatDateKey(new Date())) {
    const normalized = Number(minutes) === 420 ? 420 : 510;
    const rec = getOfficeRecord(dateKey);
    rec.targetMinutes = normalized;
    setOfficeRecord(dateKey, rec);
    if (dateKey === formatDateKey(new Date())) {
      store.officeConfig.defaultTargetMinutes = normalized;
      syncOfficeConfigToFirebase();
    }
    syncOfficeDayToFirebase(dateKey);
    renderOfficeTimerUI();
    renderCalendar();
    renderHomeSchedule();
    if (document.getElementById("officeTimerDialog")?.open) {
      renderOfficeDialog();
    }
  }

  function handleOfficeNetworkUpdate(networkInfo) {
    if (!networkInfo || typeof networkInfo !== "object") return;
    officeState.network = networkInfo;
    const isOffice = matchesOfficeNetwork(networkInfo, store.officeConfig.officeNetworks);
    const reconnected = !officeState.wasOnOfficeNetwork && isOffice;

    if (reconnected) {
      officeState.manualPausedOnCurrentConnection = false;
      if (store.officeConfig.autoStartOnOfficeNetwork && !officeState.isRunning) {
        startOfficeTimer("network-reconnect");
      }
    } else if (
      isOffice &&
      store.officeConfig.autoStartOnOfficeNetwork &&
      !officeState.isRunning &&
      !officeState.manualPausedOnCurrentConnection
    ) {
      startOfficeTimer("network-auto");
    } else if (!isOffice) {
      officeState.manualPausedOnCurrentConnection = false;
    }

    officeState.wasOnOfficeNetwork = isOffice;
    renderOfficeTimerUI();
    if (document.getElementById("officeTimerDialog")?.open) {
      renderOfficeDialog();
    }
  }

  async function refreshOfficeNetwork() {
    if (window.jarvisCore?.adapters?.network?.getCurrentNetwork) {
      try {
        const net = await window.jarvisCore.adapters.network.getCurrentNetwork();
        handleOfficeNetworkUpdate(net);
        return net;
      } catch (err) {
        console.error("Failed to detect mobile network:", err);
      }
    }
    if (window.officeTimerAPI?.getNetwork) {
      try {
        const net = await window.officeTimerAPI.getNetwork();
        handleOfficeNetworkUpdate(net);
        return net;
      } catch (err) {
        console.error("Failed to detect network:", err);
      }
    }
    const fallback = {
      connected: navigator.onLine,
      type: navigator.onLine ? "online" : "none",
      name: navigator.onLine ? (store.officeConfig.officeNetworks[0] || "Online") : "",
      identifiers: [],
    };
    handleOfficeNetworkUpdate(fallback);
    return fallback;
  }

  function tickOfficeTimer() {
    const nowMs = Date.now();
    const currentKey = formatDateKey(new Date(nowMs));

    if (currentKey !== officeState.activeDateKey) {
      const wasRunning = officeState.isRunning;
      if (wasRunning) {
        pauseOfficeTimer("midnight-rollover");
      }
      officeState.activeDateKey = currentKey;
      officeState.manualPausedOnCurrentConnection = false;
      if (
        wasRunning ||
        (store.officeConfig.autoStartOnOfficeNetwork &&
          matchesOfficeNetwork(officeState.network, store.officeConfig.officeNetworks))
      ) {
        startOfficeTimer("midnight-continue");
      }
    }

    if (officeState.isRunning) {
      officeState.lastTickMs = nowMs;
      const rec = getOfficeRecord(currentKey);
      const targetSecs = rec.targetMinutes * 60;

      flushActiveSession(rec, true);
      rec.elapsedSeconds = getTrackedOfficeSeconds(rec, nowMs);
      const completed = rec.elapsedSeconds >= targetSecs;
      flushActiveSession(rec, !completed);
      setOfficeRecord(currentKey, rec);

      if (completed) {
        officeState.isRunning = false;
        officeState.manualPausedOnCurrentConnection = true;
        syncOfficeDayToFirebase(currentKey);
      }

      if (completed && officeState.notifiedDateKey !== currentKey) {
        officeState.notifiedDateKey = currentKey;
        if ("Notification" in window && Notification.permission === "granted") {
          new Notification("Office target complete", {
            body: `You completed ${formatTargetShort(rec.targetMinutes)} in office today!`,
          });
        }
      }

      if (nowMs - officeState.lastSyncMs >= 30000) {
        syncOfficeDayToFirebase(currentKey);
      }
    } else {
      officeState.lastTickMs = nowMs;
    }

    renderOfficeTimerUI();
  }

  function renderOfficeTimerUI() {
    const todayKey = formatDateKey(new Date());
    const rec = getOfficeRecord(todayKey);
    const targetSecs = rec.targetMinutes * 60;
    const firstSession = rec.sessions.find((session) => Number.isFinite(Date.parse(session.start)));
    const startedAt = firstSession ? new Date(firstSession.start) : null;
    const nowMs = Date.now();
    const elapsedSeconds = getTrackedOfficeSeconds(rec, nowMs);
    const remainingSecs = targetSecs - elapsedSeconds;
    const completed = remainingSecs <= 0;
    const pct = Math.min(100, (elapsedSeconds / targetSecs) * 100);
    const expectedEnd = startedAt
      ? new Date(nowMs + remainingSecs * 1000)
      : null;
    const statusbarOfficeStart = document.getElementById("statusbarOfficeStart");
    const statusbarOfficeElapsed = document.getElementById(
      "statusbarOfficeElapsed",
    );
    const statusbarOfficeEnd = document.getElementById("statusbarOfficeEnd");
    statusbarOfficeElapsed
      ?.closest(".statusbar-office-elapsed")
      ?.classList.toggle("is-running", officeState.isRunning);
    if (statusbarOfficeStart) {
      statusbarOfficeStart.textContent = startedAt
        ? formatTimeShort(startedAt)
        : "--:--";
    }
    if (statusbarOfficeElapsed) {
      statusbarOfficeElapsed.textContent = formatHMS(elapsedSeconds);
    }
    if (statusbarOfficeEnd) {
      statusbarOfficeEnd.textContent = expectedEnd
        ? formatTimeShort(expectedEnd)
        : "--:--";
    }
    const statusbarOfficeTiming = document.querySelector(
      ".statusbar-office-timing",
    );
    if (statusbarOfficeTiming) {
      statusbarOfficeTiming.title = officeState.isRunning
        ? `Started ${startedAt ? startedAt.toLocaleString() : "today"} · ${formatHM(elapsedSeconds)} tracked · Estimated end ${expectedEnd.toLocaleString()}`
        : startedAt
          ? `Paused · ${formatHM(elapsedSeconds)} tracked · Estimated end if resumed now: ${expectedEnd.toLocaleString()}`
          : "Office timer has not started today";
    }
    if (statusbarOfficeElapsed) {
      statusbarOfficeElapsed.title = `${formatHM(elapsedSeconds)} of ${formatTargetShort(rec.targetMinutes)} tracked`;
    }
    const timeRangeEl = document.getElementById("officeTimerTimeRange");
    if (timeRangeEl) {
      timeRangeEl.textContent = startedAt
        ? `Start ${formatTimeShort(startedAt)} · End ${formatTimeShort(expectedEnd)}`
        : "Connect to office Wi-Fi to start";
      timeRangeEl.title = startedAt
        ? `Started ${startedAt.toLocaleString()} · ${
            officeState.isRunning ? "Estimated end" : "Estimated end if resumed now"
          } ${expectedEnd.toLocaleString()}`
        : "Timer starts automatically when you connect to a noted office network";
    }

    const bar = document.getElementById("officeTimerBar");
    if (bar) {
      bar.classList.toggle("is-running", officeState.isRunning);
      bar.classList.toggle("is-completed", completed);
    }

    const remainingEl = document.getElementById("officeTimerRemaining");
    if (remainingEl) {
      remainingEl.textContent = completed
        ? `+${formatHM(Math.abs(remainingSecs))}`
        : `${formatHM(remainingSecs)} left`;
    }
    const fillEl = document.getElementById("officeTimerProgressFill");
    if (fillEl) fillEl.style.width = `${pct}%`;
    const progressEl = document.querySelector(".office-timer-progress");
    if (progressEl) {
      progressEl.setAttribute("aria-valuenow", String(Math.round(pct)));
      progressEl.setAttribute("aria-valuetext", `${Math.round(pct)}% complete`);
    }

    document.querySelectorAll("[data-office-target]").forEach((btn) => {
      btn.classList.toggle(
        "active",
        Number(btn.dataset.officeTarget) === rec.targetMinutes,
      );
    });

    const isOffice = matchesOfficeNetwork(officeState.network, store.officeConfig.officeNetworks);
    const netPill = document.getElementById("officeNetworkBtn");
    const netText = document.getElementById("officeNetworkText");
    const statusbarNetwork = document.getElementById(
      "statusbarOfficeNetwork",
    );
    const statusbarNetworkName = document.getElementById(
      "statusbarOfficeNetworkName",
    );
    if (netPill && netText) {
      netPill.classList.toggle("is-office", isOffice);
      const netIcon = netPill.querySelector(".feather-icon");
      const statusbarNetIcon =
        statusbarNetwork?.querySelector(".feather-icon");
      if (netIcon) {
        netIcon.dataset.feather = officeState.network.connected ? "wifi" : "wifi-off";
        initializeFeatherIcons(netPill);
      }
      if (statusbarNetIcon && statusbarNetwork) {
        statusbarNetwork.classList.toggle("is-office", isOffice);
        statusbarNetIcon.dataset.feather = officeState.network.connected
          ? "wifi"
          : "wifi-off";
        initializeFeatherIcons(statusbarNetwork);
      }
      if (officeState.network.connected && officeState.network.name) {
        netText.textContent = isOffice
          ? `${officeState.network.name} · Office`
          : officeState.network.name;
        if (statusbarNetworkName) {
          statusbarNetworkName.textContent = officeState.network.name;
        }
      } else {
        netText.textContent = "Offline";
        if (statusbarNetworkName) statusbarNetworkName.textContent = "Offline";
      }
    }

    // Live-update Calendar summary & today chip if Calendar is visible
    const calTodayEl = document.getElementById("calOfficeTodayValue");
    if (calTodayEl) {
      calTodayEl.textContent = `${formatHM(elapsedSeconds)} / ${formatTargetShort(rec.targetMinutes)}`;
    }
    const calTodayMeta = document.getElementById("calOfficeTodayMeta");
    if (calTodayMeta) {
      calTodayMeta.textContent = officeState.isRunning
        ? `Tracking live on ${officeState.network.name || "office network"}`
        : completed
          ? "Daily office target reached"
          : isOffice
            ? "Connected to office network (paused)"
            : "Waiting for office network";
    }
    const todayChip = document.querySelector(`.calendar-office-chip[data-office-date="${todayKey}"]`);
    if (todayChip) {
      todayChip.textContent = `Office ${formatHM(elapsedSeconds)}${completed ? " ✓" : ""}`;
      todayChip.classList.toggle("is-met", completed);
    }
  }

  function renderOfficeDialog() {
    const net = officeState.network;
    const isOffice = matchesOfficeNetwork(net, store.officeConfig.officeNetworks);
    const currentNetEl = document.getElementById("officeDialogCurrentNet");
    const matchStatusEl = document.getElementById("officeDialogMatchStatus");
    if (currentNetEl) {
      currentNetEl.textContent = net.connected && net.name ? net.name : "Not connected";
    }
    if (matchStatusEl) {
      matchStatusEl.textContent = !net.connected
        ? "Connect to your office Wi-Fi or LAN to auto-start"
        : isOffice
          ? "Matches noted office network · auto-start ready"
          : "Connected, but not noted as an office network yet";
    }

    const listEl = document.getElementById("officeNotedNetworksList");
    if (listEl) {
      listEl.replaceChildren(
        ...store.officeConfig.officeNetworks.map((netName) => {
          const chip = makeElement("span", "produce-chip");
          chip.append(makeElement("span", "", netName));
          const remove = makeElement("button", "produce-remove");
          remove.type = "button";
          remove.dataset.removeOfficeNetwork = netName;
          remove.setAttribute("aria-label", `Remove ${netName}`);
          remove.append(makeFeatherIcon("x"));
          chip.append(remove);
          return chip;
        }),
      );
    }

    document.getElementById("officeDefaultTargetSelect").value = String(
      store.officeConfig.defaultTargetMinutes,
    );
    document.getElementById("officeAutoStartToggle").checked =
      store.officeConfig.autoStartOnOfficeNetwork !== false;

    const inspectDate = officeState.inspectDateKey || formatDateKey(new Date());
    document.getElementById("officeInspectDate").value = inspectDate;
    document.getElementById("officeInspectHeading").textContent =
      inspectDate === formatDateKey(new Date())
        ? "TODAY'S LOG"
        : `LOG FOR ${inspectDate}`;

    const rec = getOfficeRecord(inspectDate);
    document.getElementById("officeDayTargetSelect").value = String(rec.targetMinutes);
    document.getElementById("officeDayMinutesInput").value = String(
      Math.round(rec.elapsedSeconds / 60),
    );
    updateFirebaseBadge(officeState.firebaseStatus);

    const sessionsEl = document.getElementById("officeDaySessionsList");
    if (sessionsEl) {
      if (!rec.sessions.length) {
        sessionsEl.replaceChildren(
          makeElement("div", "empty-state", "No sessions logged for this date yet."),
        );
      } else {
        sessionsEl.replaceChildren(
          ...rec.sessions.map((s) => {
            const row = makeElement("div", "office-session-row");
            const startLabel = new Date(s.start).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            });
            const endLabel = s.active
              ? "Active"
              : s.end
              ? new Date(s.end).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })
              : "—";
            row.append(
              makeElement("span", "", `${s.network || "Office"} · ${startLabel} – ${endLabel}`),
              makeElement("small", "", formatHM(s.durationSeconds)),
            );
            return row;
          }),
        );
      }
    }
  }

  function openOfficeDialog(dateKey = formatDateKey(new Date())) {
    officeState.inspectDateKey = dateKey;
    renderOfficeDialog();
    document.getElementById("officeTimerDialog").showModal();
  }

  async function initOfficeTimer() {
    renderOfficeTimerUI();

    const todayKey = formatDateKey(new Date());
    const [configRes, todayRes] = await Promise.all([
      callOfficeApi("getConfig", "/api/office-timer/config", "GET"),
      callOfficeApi(
        "getDay",
        `/api/office-timer/attendance?date=${encodeURIComponent(todayKey)}`,
        "GET",
        todayKey,
      ),
    ]);

    if (configRes?.success && configRes.config) {
      const configuredNetworks = Array.isArray(configRes.config.officeNetworks)
        ? configRes.config.officeNetworks.map((network) =>
            String(network || "").trim().toLowerCase(),
          )
        : [];
      const needsDefaultNetworkMigration =
        DEFAULT_OFFICE_CONFIG.officeNetworks.some(
          (network) => !configuredNetworks.includes(network.toLowerCase()),
        );
      store.officeConfig = normalizeOfficeConfig(configRes.config);
      save(keys.officeConfig, store.officeConfig);
      if (needsDefaultNetworkMigration) {
        await syncOfficeConfigToFirebase();
      }
    }

    if (todayRes?.success && todayRes.record) {
      const localToday = getOfficeRecord(todayKey);
      if (todayRes.record.elapsedSeconds >= localToday.elapsedSeconds) {
        setOfficeRecord(todayKey, todayRes.record);
      } else if (localToday.elapsedSeconds > 0) {
        syncOfficeDayToFirebase(todayKey);
      }
      updateFirebaseBadge("FIREBASE SYNCED");
    } else {
      updateFirebaseBadge(todayRes?.success ? "FIREBASE READY" : "LOCAL MODE");
    }

    const todayRecord = getOfficeRecord(todayKey);
    const activeSession = [...todayRecord.sessions].reverse().find((session) => session.active === true);
    if (activeSession) {
      const nowMs = Date.now();
      const sessionStartMs = Date.parse(activeSession.start);
      const targetSeconds = todayRecord.targetMinutes * 60;
      activeSession.durationSeconds = Number.isFinite(sessionStartMs)
        ? Math.max(0, Math.floor((nowMs - sessionStartMs) / 1000))
        : activeSession.durationSeconds;
      activeSession.end = new Date(nowMs).toISOString();
      todayRecord.elapsedSeconds = getTrackedOfficeSeconds(todayRecord, nowMs);
      if (todayRecord.elapsedSeconds >= targetSeconds) {
        activeSession.active = false;
        todayRecord.lastCheckOut = formatTimeShort(new Date(nowMs));
      } else {
        officeState.isRunning = true;
      }
      officeState.lastTickMs = nowMs;
      setOfficeRecord(todayKey, todayRecord);
      await syncOfficeDayToFirebase(todayKey);
    }

    if (window.officeTimerAPI?.onNetworkChanged) {
      window.officeTimerAPI.onNetworkChanged((net) => handleOfficeNetworkUpdate(net));
    }
    if (window.officeTimerAPI?.onPowerEvent) {
      window.officeTimerAPI.onPowerEvent((evt) => {
        if (evt?.type === "resume") {
          refreshOfficeNetwork();
        }
      });
    }

    window.addEventListener("online", () => refreshOfficeNetwork());
    window.addEventListener("offline", () => refreshOfficeNetwork());

    await refreshOfficeNetwork();
    renderOfficeTimerUI();
    renderCalendar();
    renderHomeSchedule();
    window.setInterval(tickOfficeTimer, 1000);
  }
  store.produce = store.produce.filter(
    (item) =>
      item &&
      typeof item.id === "string" &&
      typeof item.name === "string" &&
      ["fruit", "vegetable", "other"].includes(item.type),
  ).map((item) => {
    const unit =
      item.unit === "kg" || item.unit === "count"
        ? item.unit
        : item.type === "fruit"
          ? "count"
          : "kg";
    return {
      ...item,
      unit,
      quantity: normalizeFoodQuantity(item.quantity, unit) || 1,
    };
  });

  store.tabs = store.tabs.filter(
    (tab) => tab && typeof tab.id === "string" && validWebUrl(tab.url),
  );
  if (!store.tabs.length) {
    store.tabs = [{ id: String(Date.now()), url: "https://example.com" }];
  }
  if (
    !Number.isInteger(store.activeTab) ||
    store.activeTab < 0 ||
    store.activeTab >= store.tabs.length
  ) {
    store.activeTab = 0;
  }

  const activeTab = () => store.tabs[store.activeTab];

  function persistTabs() {
    save(keys.tabs, store.tabs);
    save(keys.activeTab, store.activeTab);
  }

  function setBrowserAssistantOpen(isOpen, focusInput = false) {
    const panel = document.getElementById("browserAssistantPanel");
    const resizer = document.getElementById("browserAssistantResizer");
    const button = document.getElementById("browserAssistantButton");
    panel.hidden = !isOpen;
    resizer.hidden = !isOpen;
    panel.inert = !isOpen;
    panel.setAttribute("aria-hidden", String(!isOpen));
    button.setAttribute("aria-expanded", String(isOpen));
    document.body.classList.toggle("browser-assistant-open", isOpen);
    requestAnimationFrame(() => {
      syncBrowserAssistantResizer();
      const resize = resizeBrowserHost();
      if (isOpen && focusInput) {
        Promise.resolve(resize).then(() => {
          if (panel.hidden || panel.inert) return;
          const input = document.getElementById("cmd");
          if (input && !input.disabled) {
            input.focus({ preventScroll: true });
          }
        });
      }
    });
    if (!isOpen) {
      button.focus();
    }
  }

  let syncBrowserAssistantResizer = () => {};

  function setupBrowserAssistantResizer() {
    const layout = document.getElementById("layout");
    const panel = document.getElementById("browserAssistantPanel");
    const resizer = document.getElementById("browserAssistantResizer");
    if (!layout || !panel || !resizer) return;

    const limits = () => {
      const availableWidth = layout.getBoundingClientRect().width;
      const handleWidth = resizer.getBoundingClientRect().width || 8;
      const minPanelWidth = Math.min(280, Math.max(180, availableWidth * 0.4));
      const maxPanelWidth = Math.max(
        minPanelWidth,
        availableWidth - Math.min(320, availableWidth * 0.45) - handleWidth,
      );
      return { minPanelWidth, maxPanelWidth, handleWidth };
    };

    const setPanelWidth = (width) => {
      const { minPanelWidth, maxPanelWidth } = limits();
      const boundedWidth = Math.round(
        Math.min(maxPanelWidth, Math.max(minPanelWidth, width)),
      );
      panel.style.flexBasis = `${boundedWidth}px`;
      resizer.setAttribute("aria-valuemin", String(Math.round(minPanelWidth)));
      resizer.setAttribute("aria-valuemax", String(Math.round(maxPanelWidth)));
      resizer.setAttribute("aria-valuenow", String(boundedWidth));
      resizer.setAttribute(
        "aria-valuetext",
        `Browser Agent panel width ${boundedWidth} pixels`,
      );
    };

    const currentPanelWidth = () =>
      panel.getBoundingClientRect().width ||
      Number.parseFloat(getComputedStyle(panel).flexBasis) ||
      320;

    const endPointerResize = (event, pointerId, moveHandler, endHandler) => {
      if (event.pointerId !== pointerId) return;
      resizer.removeEventListener("pointermove", moveHandler);
      resizer.removeEventListener("pointerup", endHandler);
      resizer.removeEventListener("pointercancel", endHandler);
    };

    resizer.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || panel.hidden) return;
      event.preventDefault();
      const layoutBounds = layout.getBoundingClientRect();
      const resizerBounds = resizer.getBoundingClientRect();
      const pointerOffset = event.clientX - resizerBounds.left;
      const pointerId = event.pointerId;
      const moveHandler = (moveEvent) => {
        if (moveEvent.pointerId !== pointerId) return;
        const resizerLeft = moveEvent.clientX - pointerOffset;
        setPanelWidth(
          layoutBounds.right - resizerLeft - resizerBounds.width,
        );
      };
      const endHandler = (endEvent) =>
        endPointerResize(endEvent, pointerId, moveHandler, endHandler);

      resizer.setPointerCapture(pointerId);
      resizer.addEventListener("pointermove", moveHandler);
      resizer.addEventListener("pointerup", endHandler);
      resizer.addEventListener("pointercancel", endHandler);
    });

    resizer.addEventListener("keydown", (event) => {
      const { minPanelWidth, maxPanelWidth } = limits();
      let nextWidth;
      if (event.key === "ArrowLeft") {
        nextWidth = currentPanelWidth() - 24;
      } else if (event.key === "ArrowRight") {
        nextWidth = currentPanelWidth() + 24;
      } else if (event.key === "Home") {
        nextWidth = minPanelWidth;
      } else if (event.key === "End") {
        nextWidth = maxPanelWidth;
      } else {
        return;
      }
      event.preventDefault();
      setPanelWidth(nextWidth);
      resizeBrowserHost();
    });

    syncBrowserAssistantResizer = () => {
      if (!panel.hidden) setPanelWidth(currentPanelWidth());
    };
    if (window.ResizeObserver) {
      new ResizeObserver(syncBrowserAssistantResizer).observe(layout);
    }
    syncBrowserAssistantResizer();
  }

  function setAssistantTab(tabName, focusTab = false) {
    const tabs = [
      document.getElementById("assistantLiveTab"),
      document.getElementById("assistantLogsTab"),
    ];
    const views = [
      document.getElementById("assistantLiveView"),
      document.getElementById("assistantLogsView"),
    ];
    const selectedIndex = tabName === "logs" ? 1 : 0;

    tabs.forEach((tab, index) => {
      const selected = index === selectedIndex;
      tab.classList.toggle("active", selected);
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      views[index].hidden = !selected;
      views[index].inert = !selected;
    });

    if (focusTab) tabs[selectedIndex].focus();
  }

  function setPage(name) {
    if (name === "assistant") {
      setPage("browser");
      setBrowserAssistantOpen(true, true);
      return;
    }
    if (name === "agent") {
      setPage("browser");
      document.querySelectorAll(".nav-link[data-page]").forEach((button) => {
        const selected = button.dataset.page === "agent";
        button.classList.toggle("active", selected);
        if (selected) button.setAttribute("aria-current", "page");
        else button.removeAttribute("aria-current");
      });
      setBrowserAssistantOpen(true, true);
      return;
    }
    if (!pages.has(name)) return;

    document.body.dataset.page = name;
    document.querySelectorAll("[data-page-view]").forEach((page) => {
      page.hidden = page.dataset.pageView !== name;
    });
    document.querySelectorAll("[data-page]").forEach((button) => {
      const selected = button.dataset.page === name;
      if (button.classList.contains("nav-link")) {
        button.classList.toggle("active", selected);
        if (selected) button.setAttribute("aria-current", "page");
        else button.removeAttribute("aria-current");
      }
    });

    if (name === "browser") {
      renderTabs();
      const currentUrl = window.jarvisCore?.tabStore?.getActiveTab?.()?.url || activeTab()?.url;
      if (currentUrl) document.getElementById("url").value = currentUrl;
      updateBookmarkButton();
    }

    if (typeof window.browserAPI?.setViewVisible === "function") {
      window.browserAPI.setViewVisible(name === "browser").catch(() => {});
    }
    if (window.jarvisCore?.tabStore) {
      window.jarvisCore.tabStore.setVisible(name === "browser").catch(() => {});
    }
    window.dispatchEvent(new CustomEvent("jarvis:page-changed", { detail: { page: name } }));

    if (name === "dashboard") renderHome();
    if (name === "finance") {
      renderFinance();
      loadFinanceKadans();
    }
    if (name === "calendar") renderCalendar();
    if (name === "food") renderFoodPage();
    requestAnimationFrame(resizeBrowserHost);
  }

  function getFoodPlan(dateKey) {
    const saved = store.foodPlans[dateKey] || {};
    return ["breakfast", "snack", "dinner"].reduce((plan, meal) => {
      const savedMeal = saved[meal] || {};
      const protein = Number(savedMeal.protein);
      plan[meal] = {
        foods: typeof savedMeal.foods === "string" ? savedMeal.foods : "",
        protein: Number.isFinite(protein)
          ? Math.max(0, Math.min(300, Math.round(protein)))
          : 0,
      };
      return plan;
    }, {});
  }

  function getCurrentBreakfastWeek() {
    const monday = new Date();
    monday.setHours(0, 0, 0, 0);
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    return Array.from({ length: 7 }, (_, index) => {
      const date = new Date(monday);
      date.setDate(monday.getDate() + index);
      return formatDateKey(date);
    });
  }

  function getRecipeProteinGrams(recipe) {
    return Math.round(
      recipe.ingredients.reduce(
        (total, ingredient) => total + ingredient.proteinGrams,
        0,
      ),
    );
  }

  function createMealRecipeAccordion(date, isToday, meal, recipe) {
    const proteinGrams = getRecipeProteinGrams(recipe);
    const card = makeElement("details", "food-recipe-accordion");
    card.dataset.date = date;
    card.dataset.today = String(isToday);
    card.dataset.meal = meal;
    card.dataset.proteinGrams = String(proteinGrams);
    card.open = isToday && meal === "breakfast";

    const summary = makeElement("summary", "food-recipe-summary");
    const recipeHeading = makeElement("span", "food-recipe-heading");
    recipeHeading.append(makeElement("strong", "", recipe.name));
    const foodIcons = makeElement("span", "food-recipe-food-icons");
    recipe.ingredients.forEach((ingredient) => {
      const food = availableFoodItems.find(
        (item) =>
          item.name.toLocaleLowerCase() === ingredient.name.toLocaleLowerCase(),
      );
      const icon = makeElement(
        "span",
        "food-recipe-food-icon",
        food?.emoji || "🍴",
      );
      icon.setAttribute("role", "img");
      icon.setAttribute("aria-label", ingredient.name);
      foodIcons.append(icon);
    });
    recipeHeading.append(foodIcons);
    const mealIcon = makeElement(
      "span",
      "food-recipe-meal-icon",
      meal === "breakfast" ? "☀️" : meal === "snack" ? "🍓" : "🌙",
    );
    mealIcon.setAttribute("role", "img");
    mealIcon.setAttribute(
      "aria-label",
      meal === "breakfast" ? "Breakfast" : meal === "snack" ? "Snack" : "Dinner",
    );
    summary.append(
      mealIcon,
      recipeHeading,
      makeElement(
        "span",
        "food-recipe-meal-chip",
        `${meal[0].toLocaleUpperCase()}${meal.slice(1)} · ~${proteinGrams} g p`,
      ),
    );
    card.append(summary);

    const recipeDetails = makeElement("div", "food-recipe-details");
    recipeDetails.append(
      makeElement(
        "p",
        "food-recipe-protein-estimate",
        `💪 Approx. ${proteinGrams} g protein per serving`,
      ),
      makeElement("h5", "food-recipe-section-title", "🧺 Ingredients"),
    );
    const ingredients = makeElement("div", "food-recipe-ingredients");
    recipe.ingredients.forEach((ingredient) => {
      const food = availableFoodItems.find(
        (item) =>
          item.name.toLocaleLowerCase() === ingredient.name.toLocaleLowerCase(),
      );
      const item = makeElement("span", "food-recipe-ingredient");
      item.append(
        makeElement("span", "food-recipe-ingredient-icon", food?.emoji || "🍴"),
        makeElement("span", "", `${ingredient.amount} ${ingredient.name}`),
      );
      ingredients.append(item);
    });
    recipeDetails.append(
      ingredients,
      makeElement("h5", "food-recipe-section-title food-recipe-method-title", "👩‍🍳 How to cook"),
    );
    const steps = makeElement("ol", "food-recipe-steps");
    recipe.steps.forEach((step) => steps.append(makeElement("li", "", step)));
    recipeDetails.append(steps);
    card.append(recipeDetails);
    return card;
  }

  function renderTodayMealChoices(plan) {
    [
      { meal: "breakfast", containerId: "todayBreakfastChoices" },
      { meal: "snack", containerId: "todaySnackChoices" },
    ].forEach(({ meal, containerId }) => {
      const container = document.getElementById(containerId);
      container.replaceChildren(
        ...SAMPLE_MEAL_RECIPES[meal].map((recipe, index) => {
          const button = makeElement("button", "food-today-recipe-option");
          button.type = "button";
          button.dataset.todayMealChoice = "";
          button.dataset.todayMeal = meal;
          button.dataset.recipeIndex = String(index);
          button.dataset.proteinGrams = String(getRecipeProteinGrams(recipe));
          button.setAttribute(
            "aria-label",
            `${recipe.name}, approximately ${getRecipeProteinGrams(recipe)} grams protein`,
          );
          button.setAttribute("aria-pressed", String(plan[meal].foods === recipe.name));
          button.title = recipe.name;

          const food = availableFoodItems.find(
            (item) =>
              item.name.toLocaleLowerCase() ===
              recipe.ingredients[0].name.toLocaleLowerCase(),
          );
          button.append(
            makeElement("span", "food-today-recipe-icon", food?.emoji || "🍴"),
            makeElement("span", "food-today-recipe-name", recipe.name),
            makeElement(
              "span",
              "food-today-recipe-protein",
              `~${getRecipeProteinGrams(recipe)} g`,
            ),
          );
          return button;
        }),
      );
    });
  }

  function renderWeeklyMealPlan(plan) {
    const weekDates = getCurrentBreakfastWeek();
    const container = document.getElementById("breakfastWeekPlan");
    const today = formatDateKey(new Date());
    const formatDate = new Intl.DateTimeFormat(undefined, {
      weekday: "long",
      month: "short",
      day: "numeric",
    });
    const toDate = (dateKey) => {
      const [year, month, day] = dateKey.split("-").map(Number);
      return new Date(year, month - 1, day);
    };
    document.getElementById("breakfastWeekRange").textContent =
      `${formatDate.format(toDate(weekDates[0]))} – ${formatDate.format(toDate(weekDates[6]))}`;
    container.replaceChildren(
      ...weekDates.map((date, index) => {
        const dayRecipes = {};
        ["breakfast", "snack", "dinner"].forEach((meal) => {
          const sampleRecipe = SAMPLE_MEAL_RECIPES[meal][index];
          dayRecipes[meal] =
            date === today
              ? SAMPLE_MEAL_RECIPES[meal].find(
                  (recipe) => recipe.name === plan[meal].foods,
                ) || sampleRecipe
              : sampleRecipe;
        });
        const mealProtein = ["breakfast", "snack", "dinner"].reduce(
          (total, meal) => total + getRecipeProteinGrams(dayRecipes[meal]),
          0,
        );
        const card = makeElement("section", "food-day-plan");
        card.dataset.date = date;
        card.dataset.today = String(date === today);
        card.dataset.proteinGrams = String(mealProtein);

        const dayHeader = makeElement("div", "food-day-header");
        dayHeader.append(
          makeElement("span", "food-day-date", formatDate.format(toDate(date))),
          makeElement(
            "span",
            "food-day-protein-badge",
            `${mealProtein} g total`,
          ),
        );
        card.append(dayHeader);

        const mealPlans = makeElement("div", "food-day-meals");
        ["breakfast", "snack", "dinner"].forEach((meal) => {
          mealPlans.append(
            createMealRecipeAccordion(
              date,
              date === today,
              meal,
              dayRecipes[meal],
            ),
          );
        });
        card.append(mealPlans);
        return card;
      }),
    );
  }

  function renderFoodPage() {
    const today = new Date();
    const dateKey = formatDateKey(today);
    const plan = getFoodPlan(dateKey);
    const todayWeekIndex = getCurrentBreakfastWeek().indexOf(dateKey);
    ["breakfast", "snack", "dinner"].forEach((meal) => {
      const sampleRecipe = SAMPLE_MEAL_RECIPES[meal][todayWeekIndex];
      const savedMeal = store.foodPlans[dateKey]?.[meal];
      const hasSavedMeal =
        savedMeal?.isSaved === true ||
        savedMeal &&
        (String(savedMeal.foods || "").trim() ||
          Number(savedMeal.protein) > 0);
      if (!hasSavedMeal && sampleRecipe) {
        plan[meal].foods = sampleRecipe.name;
        plan[meal].protein = getRecipeProteinGrams(sampleRecipe);
      }
    });
    renderTodayMealChoices(plan);
    renderWeeklyMealPlan(plan);

    const breakfastProtein = plan.breakfast.protein;
    const snackProtein = plan.snack.protein;
    const dinnerProtein = plan.dinner.protein;
    const totalProtein = breakfastProtein + snackProtein + dinnerProtein;
    const breakfastEndPercent = totalProtein
      ? (breakfastProtein / totalProtein) * 100
      : 0;
    const snackEndPercent = totalProtein
      ? ((breakfastProtein + snackProtein) / totalProtein) * 100
      : 0;
    const chartBackground = totalProtein
      ? `conic-gradient(var(--food-protein-breakfast) 0% ${breakfastEndPercent}%, var(--food-protein-snack) ${breakfastEndPercent}% ${snackEndPercent}%, var(--food-protein-dinner) ${snackEndPercent}% 100%)`
      : "conic-gradient(var(--food-protein-track) 0% 100%)";
    const chartLabel = totalProtein
      ? `Estimated protein: ${breakfastProtein} grams at breakfast, ${snackProtein} grams at snack, and ${dinnerProtein} grams at dinner`
      : "No protein planned yet";
    const todayChart = document.getElementById("todayProteinPieChart");
    todayChart.style.background = chartBackground;
    todayChart.setAttribute("aria-label", chartLabel);
    todayChart.dataset.total = String(totalProtein);
    document.getElementById("todayProteinBreakfast").textContent =
      String(breakfastProtein);
    document.getElementById("todayProteinSnack").textContent =
      String(snackProtein);
    document.getElementById("todayProteinDinner").textContent =
      String(dinnerProtein);
    renderProduce();
    void loadAvailableFoodCatalog();
  }

  function updateFoodProduceCount() {
    const produceCount = store.produce.length;

    document.getElementById("foodProduceCount").textContent =
      `${produceCount} ${produceCount === 1 ? "item" : "items"}`;
  }

  function renderProduceGroup(type, containerId) {
    const container = document.getElementById(containerId);
    const items = store.produce.filter((item) => item.type === type);
    if (!items.length) {
      container.replaceChildren(
        makeElement(
          "span",
          "produce-empty",
          type === "fruit"
            ? "No fruits added yet"
            : type === "vegetable"
              ? "No vegetables added yet"
              : "No other foods added yet",
        ),
      );
      return;
    }

    container.replaceChildren(
      ...items.map((item) => {
        const chip = makeElement("span", "produce-chip");
        chip.append(makeElement("span", "produce-chip-name", item.name));
        chip.append(
          makeElement(
            "span",
            "produce-chip-quantity",
            `${formatFoodQuantity(item.quantity)} ${item.unit}`,
          ),
        );
        const remove = makeElement("button", "produce-remove");
        remove.type = "button";
        remove.dataset.removeProduce = item.id;
        remove.setAttribute(
          "aria-label",
          `Remove ${item.name}, ${formatFoodQuantity(item.quantity)} ${item.unit}`,
        );
        remove.append(makeFeatherIcon("x"));
        chip.append(remove);
        return chip;
      }),
    );
  }

  function createAvailableFoodButton(item) {
    const existing = store.produce.find(
      (produce) =>
        produce.type === item.type &&
        produce.name.toLocaleLowerCase() === item.name.toLocaleLowerCase() &&
        produce.unit === item.unit,
    );
    const button = makeElement("button", "available-food-option");
    button.type = "button";
    button.dataset.addAvailableFood = item.id;
    button.classList.toggle("has-quantity", Boolean(existing));
    button.setAttribute(
      "aria-label",
      existing
        ? `Add ${formatFoodQuantity(item.defaultQuantity)} ${item.unit} of ${item.name}; current amount ${formatFoodQuantity(existing.quantity)} ${existing.unit}`
        : `Add ${formatFoodQuantity(item.defaultQuantity)} ${item.unit} of ${item.name}`,
    );
    button.append(
      makeElement("span", "available-food-emoji", item.emoji),
      makeElement("span", "available-food-name", item.name),
      makeElement(
        "span",
        "available-food-action",
        `+${formatFoodQuantity(item.defaultQuantity)} ${item.unit}`,
      ),
    );
    return button;
  }

  function renderAvailableFoodGroup(type, containerId) {
    const container = document.getElementById(containerId);
    container.replaceChildren(
      ...availableFoodItems
        .filter((item) => item.type === type)
        .map(createAvailableFoodButton),
    );
  }

  function renderAvailableFoodItems() {
    renderAvailableFoodGroup("fruit", "foodAvailableFruits");
    renderAvailableFoodGroup("vegetable", "foodAvailableVegetables");
    renderAvailableFoodGroup("other", "foodAvailableOther");
  }

  function updateProduceQuantityConstraints() {
    const unit = document.getElementById("produceUnit").value;
    const quantityInput = document.getElementById("produceQuantity");
    quantityInput.min = unit === "count" ? "1" : "0.1";
    quantityInput.step = unit === "count" ? "1" : "0.1";
    const quantity = Number(quantityInput.value);
    if (unit === "count" && Number.isFinite(quantity) && quantity > 0) {
      quantityInput.value = String(Math.max(1, Math.round(quantity)));
    }
  }

  function updateProduceEntryDefaults() {
    const name = document.getElementById("produceName").value.trim();
    const catalogItem = availableFoodItems.find(
      (item) => item.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
    );
    const typeSelect = document.getElementById("produceType");
    const unitSelect = document.getElementById("produceUnit");
    const quantityInput = document.getElementById("produceQuantity");

    if (catalogItem) {
      typeSelect.value = catalogItem.type;
      unitSelect.value = catalogItem.unit;
      quantityInput.value = String(catalogItem.defaultQuantity);
    } else {
      unitSelect.value = typeSelect.value === "fruit" ? "count" : "kg";
      quantityInput.value = "1";
    }
    updateProduceQuantityConstraints();
  }

  async function loadAvailableFoodCatalog() {
    if (foodCatalogLoaded || foodCatalogLoading) return;
    foodCatalogLoading = true;
    const status = document.getElementById("foodCatalogStatus");
    status.dataset.state = "loading";
    status.textContent = "Connecting to Firebase…";

    try {
      const { getAvailableFoodItems } = await import(
        "../../database/foodCatalogService.js"
      );
      const result = await getAvailableFoodItems();
      if (!result.success) {
        throw new Error(result.error || "Firebase food catalog is unavailable.");
      }
      availableFoodItems = result.items;
      foodCatalogLoaded = true;
      status.dataset.state = "connected";
      status.textContent = "Sample foods synced from Firebase.";
    } catch (error) {
      console.error("[Food] Unable to load the Firebase food catalog:", error);
      status.dataset.state = "offline";
      status.textContent = `Firebase unavailable; showing demo foods. ${error.message}`;
    } finally {
      foodCatalogLoading = false;
      renderAvailableFoodItems();
    }
  }

  function renderProduce() {
    renderProduceGroup("fruit", "availableFruits");
    renderProduceGroup("vegetable", "availableVegetables");
    renderProduceGroup("other", "availableOtherFoods");
    updateFoodProduceCount();
    renderAvailableFoodItems();
  }

  function resizeBrowserHost() {
    if (window.electronAPI?.resizeBrowser) {
      return window.electronAPI.resizeBrowser().catch((error) => {
        console.error("Unable to resize the browser view:", error);
      });
    }
    if (window.jarvisCore?.isCapacitor && window.jarvisCore?.tabStore) {
      const el = document.getElementById("browser");
      if (el && document.body.dataset.page === "browser") {
        const r = el.getBoundingClientRect();
        return window.jarvisCore.tabStore.setViewportBounds({
          x: Math.round(r.left),
          y: Math.round(r.top),
          width: Math.round(r.width),
          height: Math.round(r.height),
        }).catch((error) => {
          console.error("Unable to resize the browser view:", error);
        });
      }
    }
    return Promise.resolve();
  }
  window.resizeJarvisBrowserHost = resizeBrowserHost;

  function renderTabs() {
    // Unified tab bar rendering is owned by tabs.js + TabStore
    if (window.tabsController && window.jarvisCore?.tabStore) {
      const tabs = window.jarvisCore.tabStore.getTabs();
      const active = window.jarvisCore.tabStore.getActiveTab();
      if (tabs.length) {
        window.tabsController.renderTabs(tabs, active?.id || tabs[0].id);
      }
    }
  }

  function getSiteLabel(url) {
    try {
      const hostname = new URL(url).hostname.replace(/^www\./, "");
      return hostname || "New tab";
    } catch {
      return "New tab";
    }
  }

  async function navigateTo(value) {
    const input = document.getElementById("url");
    input.value = value;
    setPage("browser");
    input.value = value;
    input.focus();
    if (typeof window.navigate === "function") {
      await window.navigate(value);
    } else {
      console.error("Browser navigation is unavailable in this renderer.");
    }
  }

  async function openTab(url = null, { isPrivate = false } = {}) {
    const target =
      url || (await window.jarvisCore?.settings?.get?.("homepage")) || "https://example.com";
    setPage("browser");
    if (window.browserAPI?.createTab) {
      await window.browserAPI.createTab(target, { makeActive: true, isPrivate });
    }
  }

  async function closeTab(tabId) {
    const id = tabId || window.tabsController?.getActiveTabId?.();
    if (id && window.browserAPI?.closeTab) {
      await window.browserAPI.closeTab(id);
    }
  }

  async function recordVisit(url, details = {}) {
    if (!validWebUrl(url)) return;
    if (details?.isPrivate) {
      const input = document.getElementById("url");
      if (input && document.activeElement !== input) input.value = url;
      updateBookmarkButton();
      return;
    }

    if (window.jarvisCore?.history) {
      await window.jarvisCore.history.recordVisit({
        url,
        title: details?.title || "",
        isPrivate: false,
      });
      store.history = window.jarvisCore.history.getAll();
    } else {
      const mostRecent = store.history[0];
      if (mostRecent?.url !== url) {
        store.history.unshift({ url, visitedAt: Date.now() });
        store.history = store.history.slice(0, 100);
        save(keys.history, store.history);
      }
    }

    const input = document.getElementById("url");
    if (input && document.activeElement !== input) input.value = url;
    updateBookmarkButton();
    renderHome();
  }

  function renderSiteRows(container, items, emptyMessage) {
    container.replaceChildren();
    if (!items.length) {
      showEmpty(container, emptyMessage);
      return;
    }

    items.forEach((item) => {
      const row = makeElement("div", "site-row");
      const favicon = makeElement(
        "span",
        "site-favicon",
        getSiteLabel(item.url).charAt(0).toUpperCase(),
      );
      const info = makeElement("span");
      info.append(
        makeElement("strong", "", getSiteLabel(item.url)),
        makeElement(
          "small",
          "",
          item.visitedAt
            ? new Date(item.visitedAt).toLocaleString([], {
                dateStyle: "medium",
                timeStyle: "short",
              })
            : item.url,
        ),
      );
      const open = makeElement("button", "site-open-button");
      open.type = "button";
      open.setAttribute("aria-label", `Open ${getSiteLabel(item.url)}`);
      open.append(makeFeatherIcon("external-link"));
      open.addEventListener("click", () => navigateTo(item.url));
      row.append(favicon, info, open);
      container.append(row);
    });
  }

  function renderHome() {
    const date = new Date();
    const eyebrow = document.querySelector(".welcome-row .eyebrow");
    eyebrow.textContent = date
      .toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" })
      .toUpperCase();

    renderSiteRows(
      document.getElementById("recentSites"),
      store.history.slice(0, 4),
      "Websites you visit will show up here.",
    );
    renderSiteRows(
      document.getElementById("bookmarkList"),
      store.bookmarks.slice(0, 4),
      "Save a page in the browser to keep it close.",
    );
    renderHomeSchedule();
  }

  function renderHomeSchedule() {
    const container = document.getElementById("homeSchedule");
    container.replaceChildren();
    const today = formatDateKey(new Date());
    const officeRec = getOfficeRecord(today);
    const hasOfficeRow = officeRec.elapsedSeconds > 0 || officeState.isRunning;

    const todaysEvents = store.events
      .filter((event) => event.date === today)
      .sort((a, b) => (a.time || "").localeCompare(b.time || ""))
      .slice(0, hasOfficeRow ? 2 : 2);

    if (hasOfficeRow) {
      const met = officeRec.elapsedSeconds >= officeRec.targetMinutes * 60;
      const row = makeElement("div", "compact-event");
      row.append(
        makeElement("span", "event-date-chip", met ? "DONE" : "OFFICE"),
        makeElement("span"),
      );
      row.children[1].append(
        makeElement(
          "strong",
          "",
          `Office Hours · ${formatHM(officeRec.elapsedSeconds)} / ${formatTargetShort(officeRec.targetMinutes)}`,
        ),
        makeElement(
          "small",
          "",
          officeState.isRunning
            ? `Tracking live (${officeState.network.name || "Office"})`
            : met
              ? "Target completed today"
              : "Paused · resumes on office network",
        ),
      );
      container.append(row);
    }

    if (!todaysEvents.length && !hasOfficeRow) {
      showEmpty(container, "Nothing scheduled yet. Add an event when you’re ready.");
      return;
    }

    todaysEvents.forEach((event) => {
      const row = makeElement("div", "compact-event");
      row.append(
        makeElement(
          "span",
          "event-date-chip",
          event.time || "ALL DAY",
        ),
        makeElement("span"),
      );
      row.children[1].append(
        makeElement("strong", "", event.title),
        makeElement("small", "", event.type || event.notes || "Today"),
      );
      container.append(row);
    });
  }

  function getEventDateTime(event) {
    const date = parseDateKey(event.date);
    if (event.time) {
      const [hours, minutes] = event.time.split(":").map(Number);
      date.setHours(hours, minutes, 0, 0);
    } else {
      date.setHours(0, 0, 0, 0);
    }
    return date;
  }

  function renderEventRow(event, options = {}) {
    const row = makeElement("div", "event-row");
    const dateChip = makeElement(
      "span",
      "event-date-chip",
      parseDateKey(event.date).toLocaleDateString([], {
        month: "short",
        day: "numeric",
      }),
    );
    const details = makeElement("span");
    const timeLabel = event.time
      ? new Date(`${event.date}T${event.time}`).toLocaleTimeString([], {
          hour: "numeric",
          minute: "2-digit",
        })
      : "All day";
    details.append(
      makeElement("strong", "", event.title),
      makeElement(
        "small",
        "",
        [event.type || "Event", timeLabel, event.notes].filter(Boolean).join(" · "),
      ),
    );
    row.append(dateChip, details);

    if (options.editable) {
      const actions = makeElement("span", "event-actions");
      const edit = makeElement("button", "", "Edit");
      edit.type = "button";
      edit.dataset.eventEdit = event.id;
      edit.setAttribute("aria-label", `Edit ${event.title}`);
      actions.append(edit);
      row.append(actions);
    }

    return row;
  }

  function getEventsForDate(date) {
    const dateKey = formatDateKey(date);
    return store.events
      .filter((event) => event.date === dateKey)
      .sort((a, b) => (a.time || "").localeCompare(b.time || ""));
  }

  function startOfWeek(date) {
    const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    start.setDate(start.getDate() - start.getDay());
    return start;
  }

  function renderCalendar() {
    const grid = document.getElementById("calendarGrid");
    const page = document.getElementById("calendarPage");
    const heading = document.getElementById("calendarHeading");
    const weekdays = document.querySelector(".calendar-weekdays");
    grid.replaceChildren();
    grid.classList.toggle("week-mode", store.calendarView === "week");
    grid.classList.toggle("day-mode", store.calendarView === "day");
    page.classList.toggle("calendar-page-day", store.calendarView === "day");
    weekdays.hidden = store.calendarView === "day";

    let dates;
    if (store.calendarView === "month") {
      const firstOfMonth = new Date(
        store.cursor.getFullYear(),
        store.cursor.getMonth(),
        1,
      );
      const firstCell = startOfWeek(firstOfMonth);
      dates = Array.from({ length: 42 }, (_, index) => {
        const date = new Date(firstCell);
        date.setDate(firstCell.getDate() + index);
        return date;
      });
      heading.textContent = store.cursor.toLocaleDateString([], {
        month: "long",
        year: "numeric",
      });
    } else if (store.calendarView === "week") {
      const firstDay = startOfWeek(store.cursor);
      dates = Array.from({ length: 7 }, (_, index) => {
        const date = new Date(firstDay);
        date.setDate(firstDay.getDate() + index);
        return date;
      });
      const lastDay = dates[6];
      heading.textContent = `${dates[0].toLocaleDateString([], { month: "short", day: "numeric" })} – ${lastDay.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })}`;
    } else {
      dates = [new Date(store.cursor)];
      heading.textContent = store.cursor.toLocaleDateString([], {
        weekday: "long",
        month: "long",
        day: "numeric",
        year: "numeric",
      });
    }

    const todayDateKey = formatDateKey(new Date());
    if (dates.length) {
      const startKey = formatDateKey(dates[0]);
      const endKey = formatDateKey(dates[dates.length - 1]);
      loadOfficeRangeFromFirebase(startKey, endKey);
    }

    let periodSeconds = 0;
    let periodLoggedDays = 0;
    let periodMetDays = 0;

    dates.forEach((date) => {
      const dateKey = formatDateKey(date);
      const cell = makeElement("div", "calendar-day");
      cell.dataset.date = dateKey;
      cell.classList.toggle("outside-month", date.getMonth() !== store.cursor.getMonth() && store.calendarView === "month");
      cell.classList.toggle("today", dateKey === todayDateKey);
      if (store.calendarView === "week") cell.classList.add("week-mode");
      if (store.calendarView === "day") cell.classList.add("day-mode");
      const dayNumber = makeElement("button", "day-number", String(date.getDate()));
      dayNumber.type = "button";
      dayNumber.dataset.date = dateKey;
      dayNumber.setAttribute(
        "aria-label",
        `Add an event on ${date.toLocaleDateString()}`,
      );
      cell.append(dayNumber);

      const officeRec = store.officeAttendance[dateKey];
      const showOfficeChip =
        officeRec && (officeRec.elapsedSeconds > 0 || (dateKey === todayDateKey && officeState.isRunning));
      if (showOfficeChip) {
        const met = officeRec.elapsedSeconds >= officeRec.targetMinutes * 60;
        const inCurrentMonth =
          store.calendarView !== "month" || date.getMonth() === store.cursor.getMonth();
        if (inCurrentMonth && officeRec.elapsedSeconds > 0) {
          periodSeconds += officeRec.elapsedSeconds;
          periodLoggedDays += 1;
          if (met) periodMetDays += 1;
        }
        const officeChip = makeElement(
          "button",
          `calendar-office-chip${met ? " is-met" : ""}`,
          `Office ${formatHM(officeRec.elapsedSeconds)}${met ? " ✓" : ""}`,
        );
        officeChip.type = "button";
        officeChip.dataset.officeDate = dateKey;
        officeChip.setAttribute(
          "aria-label",
          `Office attendance on ${dateKey}: ${formatHM(officeRec.elapsedSeconds)} of ${formatTargetShort(officeRec.targetMinutes)}`,
        );
        cell.append(officeChip);
      }

      getEventsForDate(date).slice(0, showOfficeChip ? 2 : 3).forEach((event) => {
        const chip = makeElement("button", "calendar-event-chip", event.title);
        chip.type = "button";
        chip.dataset.eventEdit = event.id;
        chip.setAttribute("aria-label", `Edit ${event.title}`);
        cell.append(chip);
      });
      const maxEvents = showOfficeChip ? 2 : 3;
      const extraCount = getEventsForDate(date).length - maxEvents;
      if (extraCount > 0) {
        cell.append(makeElement("span", "calendar-event-chip", `+${extraCount} more`));
      }
      grid.append(cell);
    });

    const todayRec = getOfficeRecord(todayDateKey);
    const calTodayVal = document.getElementById("calOfficeTodayValue");
    const calPeriodVal = document.getElementById("calOfficePeriodValue");
    const calPeriodMeta = document.getElementById("calOfficePeriodMeta");
    const calNetVal = document.getElementById("calOfficeNetworkValue");
    if (calTodayVal) {
      calTodayVal.textContent = `${formatHM(todayRec.elapsedSeconds)} / ${formatTargetShort(todayRec.targetMinutes)}`;
    }
    if (calPeriodVal) {
      calPeriodVal.textContent = formatHM(periodSeconds);
    }
    if (calPeriodMeta) {
      calPeriodMeta.textContent = `${periodMetDays} / ${periodLoggedDays} logged days met target`;
    }
    if (calNetVal) {
      calNetVal.textContent = store.officeConfig.officeNetworks.join(", ") || "Not set";
    }

    document.querySelectorAll("[data-calendar-view]").forEach((button) => {
      button.classList.toggle(
        "active",
        button.dataset.calendarView === store.calendarView,
      );
    });

    const upcoming = document.getElementById("upcomingEvents");
    const now = new Date();
    const todayKey = formatDateKey(now);
    const upcomingEvents = store.events
      .filter((event) => event.date >= todayKey)
      .sort((a, b) => getEventDateTime(a) - getEventDateTime(b))
      .slice(0, 6);

    if (!upcomingEvents.length) {
      showEmpty(upcoming, "No upcoming events. Your calendar is ready when you are.");
    } else {
      upcoming.replaceChildren(
        ...upcomingEvents.map((event) => renderEventRow(event, { editable: true })),
      );
    }

    document.getElementById("reminderStatus").textContent = store.remindersEnabled
      ? "Desktop reminders are on"
      : "Reminders are off";
  }

  function openEventDialog(dateKey = formatDateKey(store.cursor), event = null) {
    const dialog = document.getElementById("eventDialog");
    const form = document.getElementById("eventForm");
    form.reset();
    document.getElementById("eventId").value = event?.id || "";
    document.getElementById("eventTitle").value = event?.title || "";
    document.getElementById("eventType").value = event?.type || "Meeting";
    document.getElementById("eventDate").value = event?.date || dateKey;
    document.getElementById("eventTime").value = event?.time || "";
    document.getElementById("eventNotes").value = event?.notes || "";
    document.getElementById("eventReminder").checked = event?.reminder === true;
    document.getElementById("eventFormTitle").textContent = event
      ? "Edit event"
      : "Add event";
    document.getElementById("deleteEventButton").hidden = !event;
    dialog.showModal();
    document.getElementById("eventTitle").focus();
  }

  function handleEventSubmit(event) {
    event.preventDefault();
    const id = document.getElementById("eventId").value || String(Date.now());
    const existing = store.events.find((item) => item.id === id);
    const item = {
      id,
      title: document.getElementById("eventTitle").value.trim(),
      type: document.getElementById("eventType").value,
      date: document.getElementById("eventDate").value,
      time: document.getElementById("eventTime").value,
      notes: document.getElementById("eventNotes").value.trim(),
      reminder: document.getElementById("eventReminder").checked,
      reminded:
        existing?.date === document.getElementById("eventDate").value &&
        existing?.time === document.getElementById("eventTime").value
          ? existing.reminded === true
          : false,
    };

    if (!item.title || !item.date) return;
    store.events = store.events.filter((entry) => entry.id !== id);
    store.events.push(item);
    save(keys.events, store.events);
    document.getElementById("eventDialog").close();
    renderCalendar();
    renderHomeSchedule();
  }

  function showUtility(title, content) {
    document.getElementById("utilityPanelTitle").textContent = title;
    document.getElementById("browserUtilityContent").replaceChildren(content);
    document.getElementById("browserUtilityPanel").hidden = false;
    requestAnimationFrame(resizeBrowserHost);
  }

  function renderUtilitySites(items, emptyMessage) {
    const list = makeElement("div", "site-list");
    if (!items.length) {
      showEmpty(list, emptyMessage);
      return list;
    }

    items.forEach((item) => {
      const row = makeElement("div", "site-row");
      const info = makeElement("span");
      info.append(
        makeElement("strong", "", getSiteLabel(item.url)),
        makeElement("small", "", item.url),
      );
      const open = makeElement("button", "site-open-button");
      open.type = "button";
      open.setAttribute("aria-label", `Open ${getSiteLabel(item.url)}`);
      open.append(makeFeatherIcon("external-link"));
      open.addEventListener("click", () => navigateTo(item.url));
      row.append(info, open);
      list.append(row);
    });
    return list;
  }

  function renderDownloadsUtility() {
    const dlManager = window.jarvisCore?.downloads;
    const items = dlManager ? dlManager.getAll() : [];
    const wrap = makeElement("div", "downloads-utility");
    if (!items.length) {
      showEmpty(wrap, "No downloads yet. Files you download will appear here.");
      return wrap;
    }

    const toolbar = makeElement("div", "downloads-toolbar");
    const clearBtn = makeElement("button", "subtle-button", "Clear completed");
    clearBtn.type = "button";
    clearBtn.addEventListener("click", async () => {
      await dlManager.clearCompleted();
      showUtility("Downloads", renderDownloadsUtility());
    });
    toolbar.append(clearBtn);
    wrap.append(toolbar);

    const list = makeElement("div", "site-list");
    items.slice(0, 20).forEach((item) => {
      const row = makeElement("div", "site-row download-row");
      const info = makeElement("span");
      const progress =
        item.totalBytes > 0
          ? `${Math.round((item.receivedBytes / item.totalBytes) * 100)}%`
          : `${Math.round(item.receivedBytes / 1024)} KB`;
      const meta =
        item.state === "in_progress"
          ? `Downloading (${progress})`
          : item.state === "completed"
            ? `Completed${item.isPrivate ? " (Private)" : ""}`
            : item.state;
      info.append(makeElement("strong", "", item.filename), makeElement("small", "", meta));

      const actionBtn = makeElement(
        "button",
        "site-open-button",
        item.state === "in_progress" ? "Cancel" : "Open",
      );
      actionBtn.type = "button";
      actionBtn.disabled = item.state === "cancelled" || item.state === "failed";
      actionBtn.addEventListener("click", async () => {
        if (item.state === "in_progress") {
          await dlManager.cancel(item.id);
        } else {
          await dlManager.open(item.id);
        }
        showUtility("Downloads", renderDownloadsUtility());
      });
      row.append(info, actionBtn);
      list.append(row);
    });
    wrap.append(list);
    return wrap;
  }

  async function openBrowserSettingsDialog() {
    const dialog = document.getElementById("browserSettingsDialog");
    if (!dialog) return;
    const settingsMgr = window.jarvisCore?.settings;
    const values = settingsMgr ? await settingsMgr.getAll() : {};

    document.getElementById("settingSearchEngine").value = values.defaultSearchEngine || "google";
    document.getElementById("settingCustomSearchUrl").value = values.customSearchUrl || "";
    document.getElementById("settingCustomSearchField").hidden =
      (values.defaultSearchEngine || "google") !== "custom";
    document.getElementById("settingHomepage").value = values.homepage || "https://example.com";
    document.getElementById("settingTheme").value = values.theme || "dark";
    document.getElementById("settingJsEnabled").checked = values.javascriptEnabled !== false;
    document.getElementById("settingBlockPopups").checked = values.blockPopups !== false;
    document.getElementById("settingHttpsOnly").checked = Boolean(values.httpsOnlyMode);
    document.getElementById("settingSafeBrowsing").checked = values.safeBrowsingEnabled !== false;
    document.getElementById("settingAiBackendUrl").value = values.aiBackendUrl || "http://127.0.0.1:9000";
    document.getElementById("settingAiAuthToken").value = values.aiAuthToken || "";

    dialog.showModal();
  }

  async function openBrowserTool(tool) {
    if (tool === "bookmark") {
      const url = document.getElementById("url").value.trim();
      if (!validWebUrl(url)) return;
      if (window.jarvisCore?.bookmarks) {
        const activeTab = window.jarvisCore.tabStore?.getActiveTab?.();
        await window.jarvisCore.bookmarks.toggle({ url, title: activeTab?.title || "" });
        store.bookmarks = window.jarvisCore.bookmarks.getAll();
      } else {
        const existing = store.bookmarks.findIndex((item) => item.url === url);
        if (existing >= 0) store.bookmarks.splice(existing, 1);
        else store.bookmarks.unshift({ url, savedAt: Date.now() });
        save(keys.bookmarks, store.bookmarks);
      }
      renderHome();
      updateBookmarkButton();
      return;
    }

    if (tool === "history") {
      const items = window.jarvisCore?.history
        ? window.jarvisCore.history.getAll(25)
        : store.history.slice(0, 15);
      showUtility(
        "Browsing history",
        renderUtilitySites(
          items,
          "Your recent browsing history will appear here.",
        ),
      );
      return;
    }

    if (tool === "downloads") {
      showUtility("Downloads", renderDownloadsUtility());
      return;
    }

    if (tool === "private") {
      await openTab(null, { isPrivate: true });
      return;
    }

    if (tool === "capture") {
      window.captureOcrController?.togglePanel?.();
      return;
    }

    if (tool === "find") {
      window.toggleFindInPageBar?.();
      return;
    }

    if (tool === "settings") {
      await openBrowserSettingsDialog();
    }
  }

  function updateBookmarkButton() {
    const button = document.querySelector('[data-browser-tool="bookmark"]');
    const currentUrl = document.getElementById("url").value;
    const isSaved = window.jarvisCore?.bookmarks
      ? window.jarvisCore.bookmarks.isBookmarked(currentUrl)
      : store.bookmarks.some((item) => item.url === currentUrl);
    button.setAttribute("aria-pressed", String(isSaved));
    button.setAttribute("aria-label", isSaved ? "Remove saved page" : "Save page");
    button.title = isSaved ? "Remove saved page" : "Save page";
  }

  function updateTheme(theme) {
    document.body.dataset.theme = theme;
    const themeToggle = document.querySelector('[data-action="toggle-theme"]');
    const themeButton = themeToggle?.querySelector(".feather-icon");
    if (themeButton) {
      themeButton.dataset.feather = theme === "dark" ? "sun" : "moon";
      initializeFeatherIcons(themeToggle);
    }
    if (themeToggle) {
      const nextTheme = theme === "dark" ? "light" : "dark";
      themeToggle.setAttribute("aria-label", `Switch to ${nextTheme} theme`);
      themeToggle.title = `Switch to ${nextTheme} theme`;
    }
    save(keys.theme, theme);
    window.jarvisCore?.settings?.set?.("theme", theme).catch(() => {});
  }

  function setWaterCount(delta) {
    const today = formatDateKey(new Date());
    const currentCount = Number(store.water[today] ?? 4);
    const next = Math.max(
      0,
      Math.min(8, (Number.isFinite(currentCount) ? currentCount : 4) + delta),
    );
    store.water[today] = next;
    save(keys.water, store.water);
    renderWaterCount(next);
  }

  function renderWaterCount(count) {
    const counter = document.getElementById("waterCount");
    counter.replaceChildren(
      document.createTextNode(`${count} `),
      makeElement("small", "", "/ 8 glasses"),
    );
  }

  function deleteEvent(id) {
    store.events = store.events.filter((event) => event.id !== id);
    save(keys.events, store.events);
    document.getElementById("eventDialog").close();
    renderCalendar();
    renderHomeSchedule();
  }

  function moveCalendar(direction) {
    if (store.calendarView === "month") {
      store.cursor.setMonth(store.cursor.getMonth() + direction);
    } else if (store.calendarView === "week") {
      store.cursor.setDate(store.cursor.getDate() + direction * 7);
    } else {
      store.cursor.setDate(store.cursor.getDate() + direction);
    }
    renderCalendar();
  }

  async function enableReminders() {
    const nativeNotif = window.jarvisCore?.adapters?.notifications;
    if (nativeNotif) {
      const perm = await nativeNotif.requestPermission();
      store.remindersEnabled = perm === "granted";
      save(keys.reminders, store.remindersEnabled);
      renderCalendar();
      return;
    }

    if (!("Notification" in window)) {
      document.getElementById("reminderStatus").textContent =
        "Desktop notifications are unavailable";
      return;
    }

    const permission =
      Notification.permission === "default"
        ? await Notification.requestPermission()
        : Notification.permission;
    store.remindersEnabled = permission === "granted";
    save(keys.reminders, store.remindersEnabled);
    renderCalendar();
  }

  function checkReminders() {
    if (!store.remindersEnabled || Notification.permission !== "granted") return;
    const now = Date.now();
    let changed = false;
    store.events.forEach((event) => {
      const eventTime = getEventDateTime(event).getTime();
      if (
        event.reminder &&
        !event.reminded &&
        eventTime >= now &&
        eventTime - now <= 30000
      ) {
        new Notification("Jarvis reminder", {
          body: event.title,
          silent: false,
        });
        event.reminded = true;
        changed = true;
      }
    });
    if (changed) save(keys.events, store.events);
  }

  function init() {
    updateTopbarDateTime();
    window.setInterval(updateTopbarDateTime, 1000);
    window.addEventListener("resize", updateTopbarDateTime);

    updateTheme(load(keys.theme, "dark") === "light" ? "light" : "dark");
    const sidebarToggle = document.getElementById("sidebarToggle");
    const setSidebarCollapsed = (collapsed, persist = true) => {
      document.body.classList.toggle("sidebar-collapsed", collapsed);
      sidebarToggle.setAttribute("aria-expanded", String(!collapsed));
      sidebarToggle.setAttribute(
        "aria-label",
        collapsed ? "Expand sidebar" : "Collapse sidebar",
      );
      sidebarToggle.title = collapsed ? "Expand sidebar" : "Collapse sidebar";
      if (persist) save(keys.sidebarCollapsed, collapsed);
      requestAnimationFrame(resizeBrowserHost);
    };

    setSidebarCollapsed(load(keys.sidebarCollapsed, false) === true, false);
    sidebarToggle.addEventListener("click", () => {
      setSidebarCollapsed(
        !document.body.classList.contains("sidebar-collapsed"),
      );
    });

    setupBrowserAssistantResizer();
    document
      .getElementById("browserAssistantButton")
      .addEventListener("click", () => {
        setBrowserAssistantOpen(
          document.getElementById("browserAssistantPanel").hidden,
          true,
        );
      });
    document
      .getElementById("closeBrowserAssistant")
      .addEventListener("click", () => setBrowserAssistantOpen(false));

    setAssistantTab("live");
    const assistantTabs = [
      document.getElementById("assistantLiveTab"),
      document.getElementById("assistantLogsTab"),
    ];
    assistantTabs.forEach((tab, index) => {
      tab.addEventListener("click", () =>
        setAssistantTab(index === 0 ? "live" : "logs"),
      );
      tab.addEventListener("keydown", (event) => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
          return;
        }
        event.preventDefault();
        const nextIndex =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? 1
              : (index + (event.key === "ArrowRight" ? 1 : -1) + 2) % 2;
        setAssistantTab(nextIndex === 0 ? "live" : "logs", true);
      });
    });

    document.querySelectorAll("[data-page]").forEach((button) => {
      button.addEventListener("click", () => setPage(button.dataset.page));
    });
    document.getElementById("financeTransactionForm").elements.date.value =
      formatDateKey(new Date());
    document
      .getElementById("financeKadanForm")
      .addEventListener("submit", async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        const username = String(data.get("username") || "").trim();
        const amount = Number(data.get("amount"));
        if (!username || !Number.isFinite(amount) || amount <= 0) {
          form.reportValidity();
          return;
        }
        if (!financeKadansLoaded) await loadFinanceKadans();
        if (!financeKadansLoaded) return;
        if (financeKadanSaving) return;
        financeKadanSaving = true;
        setFinanceKadanStatus("Saving kadan to Firebase...");
        try {
          if (editingFinanceKadanId) {
            await window.financeKadanAPI.update(editingFinanceKadanId, {
              username,
              amount,
            });
            store.financeKadans = store.financeKadans.map((kadan) =>
              kadan.id === editingFinanceKadanId
                ? { ...kadan, username, amount }
                : kadan,
            );
          } else {
            const id = await window.financeKadanAPI.add({ username, amount });
            store.financeKadans.push({ id, username, amount });
          }
          renderFinanceKadans();
          resetFinanceKadanForm();
          setFinanceKadanStatus("Synced with Firebase.");
        } catch (error) {
          console.error("[Firebase] Unable to save finance kadan:", error);
          setFinanceKadanStatus(
            `Unable to save kadan: ${error.message || String(error)}`,
            true,
          );
        } finally {
          financeKadanSaving = false;
        }
      });
    document.getElementById("financeKadanCancel").addEventListener("click", () => {
      resetFinanceKadanForm();
      setFinanceKadanStatus("Changes cancelled.");
    });
    document.getElementById("financeKadanList").addEventListener("click", async (event) => {
      const button = event.target.closest("[data-finance-kadan-edit], [data-finance-kadan-delete]");
      if (!button || financeKadanSaving) return;
      const kadan = store.financeKadans.find(
        (item) =>
          item.id ===
          (button.dataset.financeKadanEdit || button.dataset.financeKadanDelete),
      );
      if (!kadan) return;
      if (button.dataset.financeKadanEdit) {
        const form = document.getElementById("financeKadanForm");
        form.elements.username.value = kadan.username;
        form.elements.amount.value = kadan.amount;
        editingFinanceKadanId = kadan.id;
        form.querySelector('[type="submit"]').textContent = "Save changes";
        document.getElementById("financeKadanCancel").hidden = false;
        form.elements.username.focus();
        setFinanceKadanStatus(`Editing ${kadan.username}.`);
        return;
      }
      if (!window.confirm(`Delete the kadan for ${kadan.username}?`)) return;
      financeKadanSaving = true;
      setFinanceKadanStatus("Deleting kadan from Firebase...");
      try {
        await window.financeKadanAPI.delete(kadan.id);
        store.financeKadans = store.financeKadans.filter(
          (item) => item.id !== kadan.id,
        );
        renderFinanceKadans();
        setFinanceKadanStatus("Synced with Firebase.");
        if (editingFinanceKadanId === kadan.id) resetFinanceKadanForm();
      } catch (error) {
        console.error("[Firebase] Unable to delete finance kadan:", error);
        setFinanceKadanStatus(
          `Unable to delete kadan: ${error.message || String(error)}`,
          true,
        );
      } finally {
        financeKadanSaving = false;
      }
    });
    document
      .getElementById("financeAssetForm")
      .addEventListener("submit", (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        const value = Number(data.get("value"));
        const type = String(data.get("type"));
        const name = String(data.get("name")).trim();
        if (
          !FINANCE_ASSET_TYPES.includes(type) ||
          !name ||
          !Number.isFinite(value) ||
          value <= 0
        ) {
          form.reportValidity();
          return;
        }
        store.financeAssets.push({
          id: makeFinanceId(),
          type,
          name,
          value,
        });
        if (save(keys.financeAssets, store.financeAssets)) {
          form.reset();
          renderFinance();
        }
      });
    document
      .getElementById("financeBudgetForm")
      .addEventListener("submit", (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        const category = String(data.get("category"));
        const limit = Number(data.get("limit"));
        if (
          !FINANCE_CATEGORIES.includes(category) ||
          !Number.isFinite(limit) ||
          limit <= 0
        ) {
          form.reportValidity();
          return;
        }
        store.financeBudgets[category] = limit;
        if (save(keys.financeBudgets, store.financeBudgets)) {
          form.reset();
          renderFinance();
        }
      });
    document
      .getElementById("financeTransactionForm")
      .addEventListener("submit", (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        const type = String(data.get("type"));
        const category = String(data.get("category"));
        const amount = Number(data.get("amount"));
        const date = String(data.get("date"));
        const description = String(data.get("description")).trim();
        if (
          (type !== "income" && type !== "expense") ||
          !FINANCE_CATEGORIES.includes(category) ||
          !Number.isFinite(amount) ||
          amount <= 0 ||
          !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
          !description
        ) {
          form.reportValidity();
          return;
        }
        store.financeTransactions.push({
          id: makeFinanceId(),
          type,
          category,
          amount,
          date,
          description,
        });
        if (save(keys.financeTransactions, store.financeTransactions)) {
          form.reset();
          form.elements.date.value = formatDateKey(new Date());
          renderFinance();
        }
      });
    document.getElementById("financeAssetGroups").addEventListener("click", (event) => {
      const button = event.target.closest("[data-finance-asset-remove]");
      if (!button) return;
      store.financeAssets = store.financeAssets.filter(
        (asset) => asset.id !== button.dataset.financeAssetRemove,
      );
      if (save(keys.financeAssets, store.financeAssets)) renderFinance();
    });
    document.getElementById("financeBudgetList").addEventListener("click", (event) => {
      const button = event.target.closest("[data-finance-budget-remove]");
      if (!button) return;
      delete store.financeBudgets[button.dataset.financeBudgetRemove];
      if (save(keys.financeBudgets, store.financeBudgets)) renderFinance();
    });
    document.getElementById("financeTransactionList").addEventListener("click", (event) => {
      const button = event.target.closest("[data-finance-transaction-remove]");
      if (!button) return;
      store.financeTransactions = store.financeTransactions.filter(
        (transaction) => transaction.id !== button.dataset.financeTransactionRemove,
      );
      if (save(keys.financeTransactions, store.financeTransactions)) renderFinance();
    });
    document.querySelector(".brand").addEventListener("click", (event) => {
      event.preventDefault();
      setPage("dashboard");
    });

    document.querySelectorAll('[data-action="toggle-theme"]').forEach((button) => {
      button.addEventListener("click", () => {
        updateTheme(document.body.dataset.theme === "dark" ? "light" : "dark");
      });
    });

    document.getElementById("produceForm").addEventListener("submit", (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const formData = new FormData(form);
      const name = String(formData.get("name") || "").trim();
      if (!name) return;
      const unit = String(formData.get("unit"));
      const quantity = normalizeFoodQuantity(formData.get("quantity"), unit);
      if (!quantity) {
        document.getElementById("foodStatus").textContent =
          "Enter a quantity greater than zero.";
        document.getElementById("produceQuantity").focus();
        return;
      }
      store.produce.push({
        id: crypto.randomUUID(),
        name,
        type: String(formData.get("type")),
        quantity,
        unit,
      });
      const saved = save(keys.produce, store.produce);
      document.getElementById("foodStatus").textContent = saved
        ? "Produce list saved on this device."
        : "Produce list could not be saved. Check available device storage.";
      form.reset();
      updateProduceQuantityConstraints();
      renderProduce();
      document.getElementById("produceName").focus();
    });

    document.getElementById("produceName").addEventListener("input", updateProduceEntryDefaults);
    document.getElementById("produceType").addEventListener("change", updateProduceEntryDefaults);
    document.getElementById("produceUnit").addEventListener("change", updateProduceQuantityConstraints);

    document.querySelector(".food-page").addEventListener("click", (event) => {
      const recipeButton = event.target.closest("[data-today-meal-choice]");
      if (recipeButton) {
        const meal = recipeButton.dataset.todayMeal;
        const recipeIndex = Number(recipeButton.dataset.recipeIndex);
        const validMeal =
          meal === "breakfast" || meal === "snack" || meal === "dinner";
        const recipes = validMeal ? SAMPLE_MEAL_RECIPES[meal] : null;
        const recipe =
          Number.isInteger(recipeIndex) && recipes
            ? recipes[recipeIndex]
            : null;
        if (!recipe) {
          document.getElementById("foodStatus").textContent =
            "That recipe is no longer available. Reload the page and try again.";
          return;
        }

        const dateKey = formatDateKey(new Date());
        const nextFoodPlans = {
          ...store.foodPlans,
          [dateKey]: {
            ...(store.foodPlans[dateKey] || {}),
            [meal]: {
              foods: recipe.name,
              protein: getRecipeProteinGrams(recipe),
              isSaved: true,
            },
          },
        };
        const saved = save(keys.foodPlans, nextFoodPlans);
        if (saved) {
          store.foodPlans = nextFoodPlans;
          renderFoodPage();
        }
        document.getElementById("foodStatus").textContent = saved
          ? `${meal[0].toLocaleUpperCase()}${meal.slice(1)} plan selected for today.`
          : "Your meal plan could not be saved. Check available device storage.";
        return;
      }

      const availableFoodButton = event.target.closest("[data-add-available-food]");
      if (availableFoodButton) {
        const item = availableFoodItems.find(
          (food) => food.id === availableFoodButton.dataset.addAvailableFood,
        );
        if (!item) {
          document.getElementById("foodStatus").textContent =
            "That food item is no longer available. Reload the page and try again.";
          return;
        }
        const existing = store.produce.find(
            (produce) =>
              produce.type === item.type &&
              produce.name.toLocaleLowerCase() === item.name.toLocaleLowerCase() &&
              produce.unit === item.unit,
        );
        if (existing) {
          existing.quantity =
            normalizeFoodQuantity(
              existing.quantity + item.defaultQuantity,
              item.unit,
            ) || existing.quantity;
        } else {
          store.produce.push({
            id: crypto.randomUUID(),
            name: item.name,
            type: item.type,
            quantity: item.defaultQuantity,
            unit: item.unit,
          });
        }
        const saved = save(keys.produce, store.produce);
        document.getElementById("foodStatus").textContent = saved
          ? `${item.name}: ${formatFoodQuantity(
              existing
                ? existing.quantity
                : item.defaultQuantity,
            )} ${item.unit} in your local list.`
          : `${item.name} could not be saved. Check available device storage.`;
        renderProduce();
        return;
      }

      const removeButton = event.target.closest("[data-remove-produce]");
      if (!removeButton) return;
      store.produce = store.produce.filter(
        (item) => item.id !== removeButton.dataset.removeProduce,
      );
      const saved = save(keys.produce, store.produce);
      document.getElementById("foodStatus").textContent = saved
        ? "Produce removed from your local list."
        : "Produce list could not be saved. Check available device storage.";
      renderProduce();
    });

    document
      .getElementById("dashboardSearchForm")
      .addEventListener("submit", (event) => {
        event.preventDefault();
        const query = document.getElementById("dashboardSearch").value.trim();
        if (query) navigateTo(query);
      });
    document
      .getElementById("climateLocationButton")
      .addEventListener("click", requestCurrentClimate);
    document
      .getElementById("climateAttribution")
      .addEventListener("click", (event) => {
        event.preventDefault();
        navigateTo(event.currentTarget.href);
      });
    document
      .getElementById("trafficRouteForm")
      .addEventListener("submit", showTrafficRoute);
    document
      .getElementById("trafficTo")
      .addEventListener("input", () => {
        savedHomeDestinationUnavailable = false;
        updateTrafficFormState();
      });

    document.querySelectorAll(".quick-action").forEach((button) => {
      button.addEventListener("click", () => navigateTo(button.dataset.url));
    });

    // #newTabButton click is handled cleanly by tabs.js

    document.querySelectorAll("[data-browser-tool]").forEach((button) => {
      button.addEventListener("click", () =>
        openBrowserTool(button.dataset.browserTool),
      );
    });

    document.getElementById("settingSearchEngine")?.addEventListener("change", (event) => {
      document.getElementById("settingCustomSearchField").hidden =
        event.target.value !== "custom";
    });

    document.querySelectorAll('[data-action="close-settings-dialog"]').forEach((button) => {
      button.addEventListener("click", () => {
        document.getElementById("browserSettingsDialog")?.close();
      });
    });

    document.getElementById("clearHistoryBtn")?.addEventListener("click", async () => {
      if (window.jarvisCore?.history) {
        await window.jarvisCore.history.clear();
      }
      store.history = [];
      save(keys.history, store.history);
      renderHome();
      document.getElementById("browserSettingsDialog")?.close();
    });

    document.getElementById("printPageBtn")?.addEventListener("click", () => {
      document.getElementById("browserSettingsDialog")?.close();
      window.browserAPI?.printPage?.();
    });

    document.getElementById("savePdfBtn")?.addEventListener("click", async () => {
      document.getElementById("browserSettingsDialog")?.close();
      await window.browserAPI?.saveAsPdf?.();
    });

    document.getElementById("openDevToolsBtn")?.addEventListener("click", () => {
      document.getElementById("browserSettingsDialog")?.close();
      window.browserAPI?.toggleDevTools?.();
    });

    document.getElementById("clearBrowsingDataBtn")?.addEventListener("click", async () => {
      if (window.jarvisCore?.history) {
        await window.jarvisCore.history.clear();
      }
      store.history = [];
      save(keys.history, store.history);
      await window.browserAPI?.clearBrowsingData?.();
      renderHome();
      document.getElementById("browserSettingsDialog")?.close();
    });

    document.getElementById("browserSettingsForm")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const settingsMgr = window.jarvisCore?.settings;
      const patch = {
        defaultSearchEngine: document.getElementById("settingSearchEngine").value,
        customSearchUrl: document.getElementById("settingCustomSearchUrl").value.trim(),
        homepage: document.getElementById("settingHomepage").value.trim() || "https://example.com",
        theme: document.getElementById("settingTheme").value === "dark" ? "dark" : "light",
        javascriptEnabled: document.getElementById("settingJsEnabled").checked,
        blockPopups: document.getElementById("settingBlockPopups").checked,
        httpsOnlyMode: document.getElementById("settingHttpsOnly").checked,
        safeBrowsingEnabled: document.getElementById("settingSafeBrowsing").checked,
        aiBackendUrl: document.getElementById("settingAiBackendUrl").value.trim() || "http://127.0.0.1:9000",
        aiAuthToken: document.getElementById("settingAiAuthToken").value,
      };
      if (settingsMgr) {
        await settingsMgr.update(patch);
      }
      updateTheme(patch.theme);
      if (window.jarvisCore?.adapters?.engine?.setSettings) {
        await window.jarvisCore.adapters.engine.setSettings(patch);
      }
      document.getElementById("browserSettingsDialog")?.close();
    });

    document
      .querySelector('[data-action="close-utility"]')
      .addEventListener("click", () => {
        document.getElementById("browserUtilityPanel").hidden = true;
        requestAnimationFrame(resizeBrowserHost);
      });

    document
      .getElementById("customizeBtn")
      .addEventListener("click", (event) => {
        const enabled = document.body.classList.toggle("customizing");
        event.currentTarget.setAttribute("aria-pressed", String(enabled));
        event.currentTarget.textContent = enabled
          ? "Done customizing"
          : "Customize";
      });
    document.getElementById("restoreCardsBtn").addEventListener("click", () => {
      store.hiddenCards = [];
      save(keys.hiddenCards, store.hiddenCards);
      document.querySelectorAll("[data-card-key]").forEach((card) => {
        card.hidden = false;
      });
      document.getElementById("restoreCardsBtn").hidden = true;
    });

    document
      .querySelectorAll('[data-action="hide-card"]')
      .forEach((button) => {
        button.addEventListener("click", () => {
          const card = button.closest("[data-card-key]");
          if (!card) return;
          card.hidden = true;
          if (!store.hiddenCards.includes(card.dataset.cardKey)) {
            store.hiddenCards.push(card.dataset.cardKey);
            save(keys.hiddenCards, store.hiddenCards);
          }
          document.getElementById("restoreCardsBtn").hidden = false;
        });
      });

    store.hiddenCards.forEach((key) => {
      const card = document.querySelector(`[data-card-key="${key}"]`);
      if (card) card.hidden = true;
    });
    document.getElementById("restoreCardsBtn").hidden =
      store.hiddenCards.length === 0;

    document.querySelectorAll("[data-calendar-view]").forEach((button) => {
      button.addEventListener("click", () => {
        store.calendarView = button.dataset.calendarView;
        renderCalendar();
      });
    });

    document
      .querySelector('[data-action="calendar-prev"]')
      .addEventListener("click", () => moveCalendar(-1));
    document
      .querySelector('[data-action="calendar-next"]')
      .addEventListener("click", () => moveCalendar(1));
    document
      .querySelector('[data-action="calendar-today"]')
      .addEventListener("click", () => {
        store.cursor = new Date();
        renderCalendar();
      });
    document
      .getElementById("addEventButton")
      .addEventListener("click", () => openEventDialog());
    document
      .getElementById("eventForm")
      .addEventListener("submit", handleEventSubmit);
    document
      .getElementById("deleteEventButton")
      .addEventListener("click", () => {
        const id = document.getElementById("eventId").value;
        if (id) deleteEvent(id);
      });
    document.querySelectorAll('[data-action="close-event"]').forEach((button) => {
      button.addEventListener("click", () =>
        document.getElementById("eventDialog").close(),
      );
    });
    document
      .getElementById("calendarGrid")
      .addEventListener("click", (event) => {
        const officeChip = event.target.closest("[data-office-date]");
        if (officeChip) {
          openOfficeDialog(officeChip.dataset.officeDate);
          return;
        }
        const editButton = event.target.closest("[data-event-edit]");
        if (editButton) {
          const selected = store.events.find(
            (item) => item.id === editButton.dataset.eventEdit,
          );
          if (selected) openEventDialog(selected.date, selected);
          return;
        }
        const cell = event.target.closest("[data-date]");
        if (cell) openEventDialog(cell.dataset.date);
      });

    document.querySelectorAll("[data-office-target]").forEach((btn) => {
      btn.addEventListener("click", () => {
        setOfficeDayTarget(Number(btn.dataset.officeTarget));
      });
    });

    document.getElementById("officeNetworkBtn")?.addEventListener("click", () => {
      openOfficeDialog(formatDateKey(new Date()));
    });
    document
      .getElementById("statusbarOfficeNetwork")
      ?.addEventListener("click", () => {
        openOfficeDialog(formatDateKey(new Date()));
      });

    document.getElementById("calOfficeSettingsBtn")?.addEventListener("click", () => {
      openOfficeDialog(formatDateKey(new Date()));
    });

    document.querySelectorAll('[data-action="close-office-dialog"]').forEach((btn) => {
      btn.addEventListener("click", () => {
        document.getElementById("officeTimerDialog").close();
      });
    });

    document.getElementById("noteCurrentNetworkBtn")?.addEventListener("click", async () => {
      const net = await refreshOfficeNetwork();
      const candidates = Array.from(
        new Set([net.name, net.ssid, net.profile, ...(net.identifiers || [])].filter(Boolean)),
      );
      if (!candidates.length) {
        updateFirebaseBadge("NO ACTIVE NETWORK");
        return;
      }
      store.officeConfig.officeNetworks = Array.from(
        new Set([...store.officeConfig.officeNetworks, ...candidates]),
      );
      await syncOfficeConfigToFirebase();
      handleOfficeNetworkUpdate(net);
      renderOfficeDialog();
      renderCalendar();
    });

    document.getElementById("addOfficeNetworkForm")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const input = document.getElementById("addOfficeNetworkInput");
      const val = String(input.value || "").trim();
      if (!val) return;
      if (!store.officeConfig.officeNetworks.some((n) => n.toLowerCase() === val.toLowerCase())) {
        store.officeConfig.officeNetworks.push(val);
        await syncOfficeConfigToFirebase();
      }
      input.value = "";
      handleOfficeNetworkUpdate(officeState.network);
      renderOfficeDialog();
      renderCalendar();
    });

    document.getElementById("officeNotedNetworksList")?.addEventListener("click", async (event) => {
      const btn = event.target.closest("[data-remove-office-network]");
      if (!btn) return;
      const targetNet = btn.dataset.removeOfficeNetwork;
      store.officeConfig.officeNetworks = store.officeConfig.officeNetworks.filter(
        (n) => n !== targetNet,
      );
      await syncOfficeConfigToFirebase();
      handleOfficeNetworkUpdate(officeState.network);
      renderOfficeDialog();
      renderCalendar();
    });

    document.getElementById("officeDefaultTargetSelect")?.addEventListener("change", async (event) => {
      store.officeConfig.defaultTargetMinutes = Number(event.target.value) === 420 ? 420 : 510;
      await syncOfficeConfigToFirebase();
      renderOfficeTimerUI();
    });

    document.getElementById("officeAutoStartToggle")?.addEventListener("change", async (event) => {
      store.officeConfig.autoStartOnOfficeNetwork = event.target.checked;
      await syncOfficeConfigToFirebase();
      if (event.target.checked) {
        handleOfficeNetworkUpdate(officeState.network);
      }
    });

    document.getElementById("officeInspectDate")?.addEventListener("change", (event) => {
      if (event.target.value) {
        officeState.inspectDateKey = event.target.value;
        renderOfficeDialog();
      }
    });

    document.getElementById("officeSaveDayBtn")?.addEventListener("click", async () => {
      const dateKey = officeState.inspectDateKey || formatDateKey(new Date());
      const targetMinutes =
        Number(document.getElementById("officeDayTargetSelect").value) === 420 ? 420 : 510;
      const minutesInput = Math.max(
        0,
        Math.min(1440, Math.round(Number(document.getElementById("officeDayMinutesInput").value) || 0)),
      );
      const rec = getOfficeRecord(dateKey);
      rec.targetMinutes = targetMinutes;
      rec.elapsedSeconds = minutesInput * 60;
      if (!rec.networkName && store.officeConfig.officeNetworks.length) {
        rec.networkName = store.officeConfig.officeNetworks[0];
      }
      setOfficeRecord(dateKey, rec);
      await syncOfficeDayToFirebase(dateKey);
      renderOfficeDialog();
      renderOfficeTimerUI();
      renderCalendar();
      renderHomeSchedule();
    });
    document
      .getElementById("upcomingEvents")
      .addEventListener("click", (event) => {
        const editButton = event.target.closest("[data-event-edit]");
        if (!editButton) return;
        const selected = store.events.find(
          (item) => item.id === editButton.dataset.eventEdit,
        );
        if (selected) openEventDialog(selected.date, selected);
      });
    document
      .getElementById("reminderPermissionButton")
      .addEventListener("click", enableReminders);

    document.body.addEventListener("click", (event) => {
      const waterButton = event.target.closest('[data-action^="water-"]');
      if (waterButton) {
        setWaterCount(waterButton.dataset.action === "water-plus" ? 1 : -1);
      }
    });

    document.addEventListener("keydown", (event) => {
      if (
        event.key === "Escape" &&
        !document.getElementById("browserAssistantPanel").hidden
      ) {
        setBrowserAssistantOpen(false);
        return;
      }

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "l") {
        event.preventDefault();
        if (document.body.dataset.page === "browser") {
          document.getElementById("url").focus();
        } else {
          setPage("dashboard");
          document.getElementById("dashboardSearch").focus();
        }
      }
    });

    window.addEventListener("resize", resizeBrowserHost);
    if (typeof ResizeObserver === "function") {
      const browserLayout = document.getElementById("layout");
      const browserHost = document.getElementById("browser");
      if (browserLayout && browserHost) {
        let resizeQueued = false;
        const browserLayoutObserver = new ResizeObserver(() => {
          if (resizeQueued || document.body.dataset.page !== "browser") return;
          resizeQueued = true;
          requestAnimationFrame(() => {
            resizeQueued = false;
            resizeBrowserHost();
          });
        });
        browserLayoutObserver.observe(browserLayout);
        browserLayoutObserver.observe(browserHost);
      }
    }
    const windowApi = window.electronAPI;
    const setMaximizedState = (isMaximized) => {
      document.body.classList.toggle("window-maximized", isMaximized);
      const maximizeButton = document.querySelector(
        '[data-window-action="maximize"]',
      );
      const icon = maximizeButton?.querySelector(".window-control-icon");
      if (icon) {
        const iconName = isMaximized ? "minimize" : "maximize";
        icon.dataset.feather = iconName;
        icon.style.setProperty("--feather-mask", `url("./icon/${iconName}.svg")`);
      }
      maximizeButton?.setAttribute("aria-label", isMaximized ? "Restore" : "Maximize");
      maximizeButton?.setAttribute("title", isMaximized ? "Restore" : "Maximize");
    };

    if (windowApi?.onWindowMaximized) {
      windowApi.onWindowMaximized(setMaximizedState);
    }

    if (windowApi?.isWindowMaximized) {
      windowApi.isWindowMaximized().then(setMaximizedState).catch((error) => {
        console.error("Unable to read window state:", error);
      });
    }

    const windowActions = {
      minimize: windowApi?.minimizeWindow,
      maximize: windowApi?.toggleMaximizeWindow,
      close: windowApi?.closeWindow,
    };

    document.querySelectorAll("[data-window-action]").forEach((button) => {
      button.addEventListener("click", () => {
        const action = windowActions[button.dataset.windowAction];
        if (typeof action !== "function") {
          console.error(`Window action is unavailable: ${button.dataset.windowAction}`);
          return;
        }

        action()
          .then((isMaximized) => {
            if (button.dataset.windowAction === "maximize") {
              setMaximizedState(isMaximized);
            }
          })
          .catch((error) => {
            console.error(`Unable to ${button.dataset.windowAction} window:`, error);
          });
      });
    });

    document.querySelector(".topbar")?.addEventListener("dblclick", (event) => {
      if (event.target.closest("button, a, input, textarea, select")) return;
      windowApi?.toggleMaximizeWindow?.().then(setMaximizedState).catch((error) => {
        console.error("Unable to toggle window maximization:", error);
      });
    });

    let urlChangedBound = false;
    const bindUrlChanged = () => {
      if (urlChangedBound || !window.browserAPI?.onURLChanged) return;
      urlChangedBound = true;
      window.browserAPI.onURLChanged(recordVisit);
    };
    bindUrlChanged();

    const bindJarvisCoreSubscriptions = (core) => {
      if (!core) return;
      bindUrlChanged();
      if (core.bookmarks) {
        store.bookmarks = core.bookmarks.getAll();
        core.bookmarks.subscribe((items) => {
          store.bookmarks = items;
          renderHome();
          updateBookmarkButton();
        });
      }
      if (core.history) {
        store.history = core.history.getAll();
        core.history.subscribe((items) => {
          store.history = items;
          renderHome();
        });
      }
      if (core.downloads) {
        core.downloads.subscribe(() => {
          const panel = document.getElementById("browserUtilityPanel");
          const title = document.getElementById("utilityPanelTitle")?.textContent;
          if (panel && !panel.hidden && title === "Downloads") {
            showUtility("Downloads", renderDownloadsUtility());
          }
        });
      }
      if (core.adapters?.lifecycle?.onBackButton) {
        core.adapters.lifecycle.onBackButton(async ({ canGoBack }) => {
          if (document.body.dataset.page === "browser") {
            const active = core.tabStore?.getActiveTab?.();
            if (active?.canGoBack) {
              await core.tabStore.back();
              return;
            }
            setPage("dashboard");
            return;
          }
          if (!canGoBack) {
            setPage("dashboard");
          }
        });
      }
      const theme = core.settings?.getAllSync?.()?.theme;
      if (theme === "dark" || theme === "light") updateTheme(theme);
    };

    if (window.jarvisCore) {
      bindJarvisCoreSubscriptions(window.jarvisCore);
    } else {
      window.addEventListener("jarvis:ready", (e) => bindJarvisCoreSubscriptions(e.detail), { once: true });
    }

    const savedWater = Number(store.water[formatDateKey(new Date())] ?? 4);
    renderWaterCount(
      Math.max(0, Math.min(8, Number.isFinite(savedWater) ? savedWater : 4)),
    );
    document.getElementById("url").value =
      window.jarvisCore?.tabStore?.getActiveTab?.()?.url || activeTab().url;
    renderTabs();
    renderHome();
    renderCalendar();
    initOfficeTimer();
    loadSavedHomeLocation();
    setPage("browser");
    if (
      !document.querySelector('[data-card-key="climate"]').hidden ||
      !document.querySelector('[data-card-key="traffic"]').hidden
    ) {
      requestCurrentClimate();
    }
    window.setInterval(checkReminders, 30000);
  }

  initializeFeatherIcons();
  init();
})();
