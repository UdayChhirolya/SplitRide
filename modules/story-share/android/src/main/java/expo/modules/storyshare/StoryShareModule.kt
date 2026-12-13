package expo.modules.storyshare

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import androidx.core.content.FileProvider
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

class StoryShareFileProvider : FileProvider()

/**
 * Sends a finished story image straight to Instagram Stories or WhatsApp
 * (where "My status" sits at the top), or saves it to the gallery.
 * Nothing is uploaded anywhere by this module; it only hands the file to the
 * app the rider picked.
 */
class StoryShareModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw CodedException("NO_CONTEXT", "App is not ready", null)

  override fun definition() = ModuleDefinition {
    Name("StoryShare")

    Function("installed") {
      mapOf(
        "instagram" to has(INSTAGRAM),
        "whatsapp" to (has(WHATSAPP) || has(WHATSAPP_BUSINESS)),
      )
    }

    // Returns true when the app opened; false when it isn't installed.
    AsyncFunction("toInstagramStory") { fileUri: String, appId: String? ->
      if (!has(INSTAGRAM)) return@AsyncFunction false
      val uri = shareable(fileUri)
      context.grantUriPermission(INSTAGRAM, uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
      // The official "add to story" entry, then Instagram's own story share screen.
      val official = Intent("com.instagram.share.ADD_TO_STORY").apply {
        setDataAndType(uri, "image/png")
        setPackage(INSTAGRAM)
        if (!appId.isNullOrBlank()) putExtra("source_application", appId)
      }
      val handler = Intent(Intent.ACTION_SEND).apply {
        type = "image/png"
        putExtra(Intent.EXTRA_STREAM, uri)
        setClassName(INSTAGRAM, "com.instagram.share.handleractivity.StoryShareHandlerActivity")
      }
      val order = if (appId.isNullOrBlank()) listOf(handler, official) else listOf(official, handler)
      launchFirst(order)
    }

    AsyncFunction("toWhatsApp") { fileUri: String, caption: String? ->
      val pkg = if (has(WHATSAPP)) WHATSAPP else if (has(WHATSAPP_BUSINESS)) WHATSAPP_BUSINESS else return@AsyncFunction false
      val uri = shareable(fileUri)
      launchFirst(listOf(Intent(Intent.ACTION_SEND).apply {
        type = "image/png"
        putExtra(Intent.EXTRA_STREAM, uri)
        if (!caption.isNullOrBlank()) putExtra(Intent.EXTRA_TEXT, caption)
        setPackage(pkg)
      }))
    }

    // Saves into Pictures/SplitRide. Android 10+ needs no permission for this.
    AsyncFunction("saveToGallery") { fileUri: String, name: String ->
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return@AsyncFunction false
      val src = File(Uri.parse(fileUri).path ?: throw CodedException("BAD_FILE", "No image", null))
      val values = ContentValues().apply {
        put(MediaStore.Images.Media.DISPLAY_NAME, name)
        put(MediaStore.Images.Media.MIME_TYPE, "image/png")
        put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/SplitRide")
        put(MediaStore.Images.Media.IS_PENDING, 1)
      }
      val resolver = context.contentResolver
      val dest = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
        ?: throw CodedException("SAVE_FAILED", "Could not save", null)
      resolver.openOutputStream(dest)?.use { out -> src.inputStream().use { it.copyTo(out) } }
      values.clear()
      values.put(MediaStore.Images.Media.IS_PENDING, 0)
      resolver.update(dest, values, null, null)
      true
    }
  }

  private fun has(pkg: String): Boolean = try {
    context.packageManager.getPackageInfo(pkg, 0); true
  } catch (_: Exception) { false }

  /** Copies the image under cache/story-share and returns a content:// link other apps may read. */
  private fun shareable(fileUri: String): Uri {
    val src = File(Uri.parse(fileUri).path ?: throw CodedException("BAD_FILE", "No image", null))
    val dir = File(context.cacheDir, "story-share").apply { mkdirs() }
    dir.listFiles()?.forEach { it.delete() }
    val out = File(dir, "splitride-${System.currentTimeMillis()}.png")
    src.copyTo(out, overwrite = true)
    return FileProvider.getUriForFile(context, "${context.packageName}.storyshare", out)
  }

  private fun launchFirst(intents: List<Intent>): Boolean {
    val activity = appContext.currentActivity ?: return false
    for (intent in intents) {
      intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      if (intent.resolveActivity(context.packageManager) == null) continue
      try {
        activity.startActivity(intent)
        return true
      } catch (_: Exception) { }
    }
    return false
  }

  companion object {
    const val INSTAGRAM = "com.instagram.android"
    const val WHATSAPP = "com.whatsapp"
    const val WHATSAPP_BUSINESS = "com.whatsapp.w4b"
  }
}
