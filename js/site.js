document.addEventListener("DOMContentLoaded", function () {
  var form = document.getElementById("user-login-form");
  if (!form) return;
  form.addEventListener("submit", function (event) {
    event.preventDefault();
    var name = document.getElementById("edit-name").value.trim();
    var pass = document.getElementById("edit-pass").value;
    var box = document.getElementById("login-msg");
    if (name === "admin" && pass === "1") {
      box.className = "messages";
      box.textContent = "Logged in with the initial account admin / 1. Measurement runs on this website: open the Download page, import images and click Start measurement.";
    } else {
      box.className = "messages error";
      box.textContent = "Unrecognized username or password.";
    }
  });
});
