package com.macstream.tv;

import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.LruCache;
import android.view.KeyEvent;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.annotation.NonNull;
import androidx.annotation.OptIn;
import androidx.appcompat.app.AppCompatActivity;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.okhttp.OkHttpDataSource;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.ui.PlayerView;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;

import okhttp3.CookieJar;
import okhttp3.Dns;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;

import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends AppCompatActivity {

    private static final String PREFS_NAME = "macstream_tv_prefs";
    private static final String CACHE_FILE = "channels_cache.json";
    private String xtreamServer = "";
    private String xtreamUser = "";
    private String xtreamPass = "";

    static class Channel {
        String id;
        String name;
        String category;
        String url;
        String logo;
        String epgNow = "";
        List<Channel> variants = new ArrayList<>();
    }

    static class CategoryItem {
        String name;
        int count;
        CategoryItem(String name, int count) { this.name = name; this.count = count; }
    }

    private LinearLayout mainUiContainer;
    private FrameLayout windowVideoSlot;
    private FrameLayout fullscreenVideoSlot;
    private PlayerView playerView;
    private LinearLayout loadingOverlay;
    private TextView txtLoadingMsg;
    private LinearLayout osdPanel;
    private TextView txtOsdTitle;
    private TextView txtOsdCategory;
    private TextView txtHeaderTitle;
    private TextView txtHeaderSub;
    private TextView txtNowTitle;
    private TextView txtNowCategory;
    private Button btnTabPortugal;
    private Button btnTabFavs;
    private Button btnTabGroups;
    private Button btnSearch;
    private Button btnRefresh;
    private Button btnQuality;
    private Button btnFavToggle;
    private Button btnFullscreen;
    private RecyclerView recyclerList;
    private LinearLayout fsDrawer;
    private RecyclerView fsRecyclerList;
    private LinearLayout searchOverlay;
    private android.widget.EditText edtSearch;
    private Button btnSearchGo;
    private Button btnSearchClear;
    private String searchQuery = "";
    private final Map<String, String> epgCache = new HashMap<>();

    private ExoPlayer exoPlayer;
    private OkHttpClient privateHttpClient;
    private final Map<String, List<InetAddress>> dohCache = new ConcurrentHashMap<>();
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final ExecutorService logoExecutor = Executors.newFixedThreadPool(4);
    private final LruCache<String, Bitmap> logoCache = new LruCache<>(180);
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Runnable hideOsdRunnable = () -> osdPanel.setVisibility(View.GONE);

    private List<Channel> allChannels = new ArrayList<>();
    private List<Channel> visibleChannels = new ArrayList<>();
    private Set<String> favIds = new HashSet<>();
    private String activeCategory = "PORTUGAL";
    private boolean showingGroups = false;
    private boolean showingFavs = false;
    private boolean isFullscreen = false;
    private Channel currentChannel = null;
    private boolean currentTryTsFallback = false;
    private String currentStreamUrl = "";

    private ChannelAdapter channelAdapter;
    private CategoryAdapter categoryAdapter;
    private SharedPreferences prefs;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setContentView(R.layout.activity_main);

        prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        favIds = new HashSet<>(prefs.getStringSet("favs", new HashSet<>()));
        xtreamServer = prefs.getString("xtream_server", "");
        xtreamUser = prefs.getString("xtream_user", "");
        xtreamPass = prefs.getString("xtream_pass", "");

        mainUiContainer = findViewById(R.id.mainUiContainer);
        windowVideoSlot = findViewById(R.id.windowVideoSlot);
        fullscreenVideoSlot = findViewById(R.id.fullscreenVideoSlot);
        playerView = findViewById(R.id.playerView);
        loadingOverlay = findViewById(R.id.loadingOverlay);
        txtLoadingMsg = findViewById(R.id.txtLoadingMsg);
        osdPanel = findViewById(R.id.osdPanel);
        txtOsdTitle = findViewById(R.id.txtOsdTitle);
        txtOsdCategory = findViewById(R.id.txtOsdCategory);
        txtHeaderTitle = findViewById(R.id.txtHeaderTitle);
        txtHeaderSub = findViewById(R.id.txtHeaderSub);
        txtNowTitle = findViewById(R.id.txtNowTitle);
        txtNowCategory = findViewById(R.id.txtNowCategory);
        btnTabPortugal = findViewById(R.id.btnTabPortugal);
        btnTabFavs = findViewById(R.id.btnTabFavs);
        btnTabGroups = findViewById(R.id.btnTabGroups);
        btnSearch = findViewById(R.id.btnSearch);
        btnRefresh = findViewById(R.id.btnRefresh);
        btnQuality = findViewById(R.id.btnQuality);
        btnFavToggle = findViewById(R.id.btnFavToggle);
        btnFullscreen = findViewById(R.id.btnFullscreen);
        recyclerList = findViewById(R.id.recyclerList);
        fsDrawer = findViewById(R.id.fsDrawer);
        fsRecyclerList = findViewById(R.id.fsRecyclerList);
        searchOverlay = findViewById(R.id.searchOverlay);
        edtSearch = findViewById(R.id.edtSearch);
        btnSearchGo = findViewById(R.id.btnSearchGo);
        btnSearchClear = findViewById(R.id.btnSearchClear);

        btnSearchGo.setOnClickListener(v -> {
            searchQuery = edtSearch.getText().toString().trim();
            searchOverlay.setVisibility(View.GONE);
            showingGroups = false;
            showChannelList();
            recyclerList.requestFocus();
        });
        btnSearchClear.setOnClickListener(v -> {
            searchQuery = "";
            edtSearch.setText("");
            searchOverlay.setVisibility(View.GONE);
            showChannelList();
            recyclerList.requestFocus();
        });

        recyclerList.setLayoutManager(new LinearLayoutManager(this));
        fsRecyclerList.setLayoutManager(new LinearLayoutManager(this));
        channelAdapter = new ChannelAdapter();
        categoryAdapter = new CategoryAdapter();
        fsRecyclerList.setAdapter(channelAdapter);

        // Colocar o PlayerView dentro do slot de modo janela inicialmente
        attachPlayerToSlot(windowVideoSlot);

        btnTabPortugal.setOnClickListener(v -> {
            showingGroups = false;
            showingFavs = false;
            activeCategory = pickDefaultPortugalCategory(allChannels);
            showChannelList();
        });

        btnTabFavs.setOnClickListener(v -> {
            showingGroups = false;
            showingFavs = true;
            showChannelList();
        });

        btnTabGroups.setOnClickListener(v -> {
            showingGroups = true;
            showingFavs = false;
            showGroupList();
        });

        btnSearch.setOnClickListener(v -> showSearchDialog());
        btnRefresh.setOnClickListener(v -> syncXtreamChannels(true));
        btnQuality.setOnClickListener(v -> showQualityDialog());

        btnFavToggle.setOnClickListener(v -> {
            if (currentChannel == null) return;
            if (favIds.contains(currentChannel.id)) favIds.remove(currentChannel.id);
            else favIds.add(currentChannel.id);
            prefs.edit().putStringSet("favs", new HashSet<>(favIds)).apply();
            updateFavButton();
            if (!showingGroups) channelAdapter.notifyDataSetChanged();
        });

        btnFullscreen.setOnClickListener(v -> setFullscreen(true));

        // Carregar cache local primeiro para arranque instantâneo
        if (loadChannelsFromCache()) {
            activeCategory = pickDefaultPortugalCategory(allChannels);
            showChannelList();
            startInitialChannel();
            // Se a cache antiga não tiver logótipos, atualiza em segundo plano
            boolean hasAnyLogo = false;
            for (Channel c : allChannels) {
                if (c.logo != null && !c.logo.isEmpty()) { hasAnyLogo = true; break; }
            }
            if (!hasAnyLogo) syncXtreamChannels(false);
        } else {
            syncXtreamChannels(false);
        }
    }

    private synchronized OkHttpClient getPrivateHttpClient() {
        if (privateHttpClient != null) return privateHttpClient;

        // Cliente auxiliar sem DoH apenas para contactar os IPs diretos dos servidores DoH (1.1.1.1 / 9.9.9.9)
        final OkHttpClient bootstrapClient = new OkHttpClient.Builder()
                .cookieJar(CookieJar.NO_COOKIES)
                .connectTimeout(5, TimeUnit.SECONDS)
                .readTimeout(5, TimeUnit.SECONDS)
                .build();

        // Resolvedor DNS-over-HTTPS (Cloudflare 1.1.1.1 + fallback Quad9 9.9.9.9)
        Dns dohDns = hostname -> {
            if (hostname == null || hostname.isEmpty()) return Dns.SYSTEM.lookup(hostname);
            // Se já for um IP numérico, devolve diretamente
            if (hostname.matches("^[0-9.]+$") || hostname.contains(":")) {
                return Dns.SYSTEM.lookup(hostname);
            }
            List<InetAddress> cached = dohCache.get(hostname);
            if (cached != null && !cached.isEmpty()) return cached;

            String[] dohEndpoints = new String[]{
                    "https://1.1.1.1/dns-query?name=" + hostname + "&type=A",
                    "https://9.9.9.9:5053/dns-query?name=" + hostname + "&type=A"
            };
            for (String ep : dohEndpoints) {
                try {
                    Request req = new Request.Builder()
                            .url(ep)
                            .header("Accept", "application/dns-json")
                            .build();
                    try (Response resp = bootstrapClient.newCall(req).execute()) {
                        if (resp.isSuccessful() && resp.body() != null) {
                            JSONObject json = new JSONObject(resp.body().string());
                            JSONArray answers = json.optJSONArray("Answer");
                            if (answers != null) {
                                List<InetAddress> addrs = new ArrayList<>();
                                for (int i = 0; i < answers.length(); i++) {
                                    JSONObject a = answers.getJSONObject(i);
                                    if (a.optInt("type") == 1) { // A record (IPv4)
                                        String ip = a.optString("data", "");
                                        if (!ip.isEmpty()) addrs.add(InetAddress.getByName(ip));
                                    }
                                }
                                if (!addrs.isEmpty()) {
                                    dohCache.put(hostname, addrs);
                                    return addrs;
                                }
                            }
                        }
                    }
                } catch (Exception ignored) {}
            }
            return Dns.SYSTEM.lookup(hostname);
        };

        privateHttpClient = new OkHttpClient.Builder()
                .dns(dohDns)
                .cookieJar(CookieJar.NO_COOKIES)
                .followRedirects(true)
                .followSslRedirects(true)
                .connectTimeout(15, TimeUnit.SECONDS)
                .readTimeout(25, TimeUnit.SECONDS)
                .build();
        return privateHttpClient;
    }

    @OptIn(markerClass = UnstableApi.class)
    private void initPlayer() {
        if (exoPlayer != null) return;

        OkHttpDataSource.Factory dataSourceFactory = new OkHttpDataSource.Factory(getPrivateHttpClient())
                .setUserAgent("VLC/3.0.20 LibVLC/3.0.20");

        exoPlayer = new ExoPlayer.Builder(this)
                .setMediaSourceFactory(new DefaultMediaSourceFactory(dataSourceFactory))
                .build();

        playerView.setPlayer(exoPlayer);

        exoPlayer.addListener(new Player.Listener() {
            @Override
            public void onPlaybackStateChanged(int playbackState) {
                if (playbackState == Player.STATE_BUFFERING) {
                    showLoading("A carregar canal...");
                } else if (playbackState == Player.STATE_READY) {
                    hideLoading();
                }
            }

            @Override
            public void onPlayerError(@NonNull PlaybackException error) {
                if (currentTryTsFallback && currentStreamUrl.contains(".m3u8")) {
                    currentTryTsFallback = false;
                    currentStreamUrl = currentStreamUrl.replaceFirst("\\.m3u8(\\?.*)?$", ".ts$1");
                    if (exoPlayer != null) {
                        exoPlayer.setMediaItem(MediaItem.fromUri(currentStreamUrl));
                        exoPlayer.prepare();
                        exoPlayer.play();
                    }
                } else {
                    showLoading("Canal indisponível no momento");
                    mainHandler.postDelayed(() -> hideLoading(), 2500);
                }
            }
        });

        if (currentChannel != null) {
            playChannel(currentChannel);
        }
    }

    private void releasePlayer() {
        if (exoPlayer != null) {
            try {
                exoPlayer.stop();
                playerView.setPlayer(null);
                exoPlayer.release();
            } catch (Exception ignored) {}
            exoPlayer = null;
        }
    }

    @Override
    protected void onStart() {
        super.onStart();
        initPlayer();
    }

    @Override
    protected void onPause() {
        super.onPause();
        // Libertar IMEDIATAMENTE o descodificador de hardware da box da Vodafone!
        releasePlayer();
    }

    @Override
    protected void onStop() {
        super.onStop();
        releasePlayer();
    }

    private void loadChannelLogo(ImageView img, String urlStr) {
        if (urlStr == null || urlStr.isEmpty()) {
            img.setImageDrawable(null);
            return;
        }
        img.setTag(urlStr);
        Bitmap cached = logoCache.get(urlStr);
        if (cached != null) {
            img.setImageBitmap(cached);
            return;
        }
        img.setImageDrawable(null);
        logoExecutor.execute(() -> {
            try {
                Request req = new Request.Builder()
                        .url(urlStr)
                        .header("User-Agent", "VLC/3.0.20 LibVLC/3.0.20")
                        .build();
                try (Response resp = getPrivateHttpClient().newCall(req).execute()) {
                    if (resp.isSuccessful() && resp.body() != null) {
                        Bitmap bmp = BitmapFactory.decodeStream(resp.body().byteStream());
                        if (bmp != null) {
                            logoCache.put(urlStr, bmp);
                            mainHandler.post(() -> {
                                if (urlStr.equals(img.getTag())) img.setImageBitmap(bmp);
                            });
                        }
                    }
                }
            } catch (Exception ignored) {}
        });
    }

    private void showSearchDialog() {
        edtSearch.setText(searchQuery);
        searchOverlay.setVisibility(View.VISIBLE);
        edtSearch.requestFocus();
    }

    private void showQualityDialog() {
        if (currentChannel == null || currentChannel.variants == null || currentChannel.variants.isEmpty()) return;
        final List<Channel> opts = currentChannel.variants;
        String[] labels = new String[opts.size()];
        for (int i = 0; i < opts.size(); i++) {
            labels[i] = opts.get(i).name;
        }
        new android.app.AlertDialog.Builder(this)
                .setTitle("⚙️ Escolher Qualidade")
                .setItems(labels, (d, which) -> playChannel(opts.get(which)))
                .show();
    }

    private void fetchShortEpg(Channel ch) {
        if (ch == null || ch.id == null || epgCache.containsKey(ch.id) || xtreamServer.isEmpty()) return;
        epgCache.put(ch.id, "");
        logoExecutor.execute(() -> {
            try {
                String streamId = ch.id.replace("xt-", "");
                String u = URLEncoder.encode(xtreamUser, "UTF-8");
                String p = URLEncoder.encode(xtreamPass, "UTF-8");
                String json = httpGet(xtreamServer + "/player_api.php?username=" + u + "&password=" + p + "&action=get_short_epg&stream_id=" + streamId + "&limit=1");
                JSONObject o = new JSONObject(json);
                JSONArray arr = o.optJSONArray("epg_listings");
                if (arr != null && arr.length() > 0) {
                    String titleB64 = arr.getJSONObject(0).optString("title", "");
                    if (!titleB64.isEmpty()) {
                        String decoded = new String(android.util.Base64.decode(titleB64, android.util.Base64.DEFAULT), StandardCharsets.UTF_8);
                        epgCache.put(ch.id, decoded);
                        mainHandler.post(() -> {
                            if (!showingGroups) {
                                int idx = visibleChannels.indexOf(ch);
                                if (idx >= 0) channelAdapter.notifyItemChanged(idx);
                            }
                        });
                    }
                }
            } catch (Exception ignored) {}
        });
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        releasePlayer();
        executor.shutdownNow();
        logoExecutor.shutdownNow();
    }

    private void attachPlayerToSlot(FrameLayout targetSlot) {
        if (playerView.getParent() instanceof ViewGroup) {
            ((ViewGroup) playerView.getParent()).removeView(playerView);
        }
        targetSlot.addView(playerView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));
    }

    private void setFullscreen(boolean full) {
        isFullscreen = full;
        if (full) {
            mainUiContainer.setVisibility(View.GONE);
            fsDrawer.setVisibility(View.GONE);
            fullscreenVideoSlot.setVisibility(View.VISIBLE);
            attachPlayerToSlot(fullscreenVideoSlot);
            showOsd();
        } else {
            osdPanel.setVisibility(View.GONE);
            fsDrawer.setVisibility(View.GONE);
            fullscreenVideoSlot.setVisibility(View.GONE);
            mainUiContainer.setVisibility(View.VISIBLE);
            attachPlayerToSlot(windowVideoSlot);
            recyclerList.requestFocus();
        }
    }

    private void showOsd() {
        if (!isFullscreen || currentChannel == null) return;
        txtOsdTitle.setText(currentChannel.name);
        txtOsdCategory.setText(currentChannel.category);
        osdPanel.setVisibility(View.VISIBLE);
        mainHandler.removeCallbacks(hideOsdRunnable);
        mainHandler.postDelayed(hideOsdRunnable, 4000);
    }

    private void showLoading(String msg) {
        txtLoadingMsg.setText(msg);
        loadingOverlay.setVisibility(View.VISIBLE);
    }

    private void hideLoading() {
        loadingOverlay.setVisibility(View.GONE);
    }

    private void updateFavButton() {
        boolean isFav = currentChannel != null && favIds.contains(currentChannel.id);
        btnFavToggle.setText(isFav ? "★ Nos Favoritos" : "☆ Favorito");
    }

    private void playChannel(Channel ch) {
        if (ch == null || ch.url == null) return;
        currentChannel = ch;
        prefs.edit().putString("last_channel_id", ch.id).apply();

        txtNowTitle.setText(ch.name);
        txtNowCategory.setText(ch.category);
        updateFavButton();
        if (!showingGroups) channelAdapter.notifyDataSetChanged();

        if (exoPlayer == null) initPlayer();
        currentStreamUrl = ch.url;
        currentTryTsFallback = true;
        showLoading("A ligar a " + ch.name + "...");
        exoPlayer.setMediaItem(MediaItem.fromUri(ch.url));
        exoPlayer.prepare();
        exoPlayer.play();

        if (isFullscreen) showOsd();
    }

    private void zapChannel(int delta) {
        if (visibleChannels.isEmpty()) return;
        int idx = 0;
        if (currentChannel != null) {
            for (int i = 0; i < visibleChannels.size(); i++) {
                if (visibleChannels.get(i).id.equals(currentChannel.id)) {
                    idx = i;
                    break;
                }
            }
        }
        int next = (idx + delta + visibleChannels.size()) % visibleChannels.size();
        playChannel(visibleChannels.get(next));
    }

    private String normalizeChannelBaseName(String raw) {
        if (raw == null) return "";
        String s = raw
                .replace("ᶠᴴᴰ", " FHD").replace("ᴴᴰ", " HD").replace("⁴ᴷ", " 4K").replace("ᵁᴴᴰ", " UHD")
                .replaceAll("(?i)\\b(FHD|UHD|4K|HD|SD|H265|H\\.265|HEVC|RAW|LOW|BACKUP|ALT|VIP|50FPS|60FPS)\\b", "")
                .replaceAll("[\\[\\]()|\\-]+", " ")
                .replaceAll("\\s+", " ")
                .trim();
        return s.isEmpty() ? raw.trim() : s;
    }

    private String channelGroupKey(String raw) {
        return normalizeChannelBaseName(raw).toLowerCase().replaceAll("[^a-z0-9]", "");
    }

    private int channelQualityScore(String name) {
        if (name == null) return 0;
        String u = name.toUpperCase();
        if (u.contains("FHD") || u.contains("ᶠᴴᴰ")) return 4;
        if (u.contains("HD") || u.contains("ᴴᴰ")) return 3;
        if (u.contains("4K") || u.contains("UHD") || u.contains("⁴ᴷ")) return 2;
        if (u.contains("H265") || u.contains("HEVC")) return 1;
        return 0;
    }

    private void showChannelList() {
        List<Channel> filtered = new ArrayList<>();
        String q = searchQuery != null ? searchQuery.trim().toLowerCase() : "";
        for (Channel c : allChannels) {
            if (!q.isEmpty()) {
                if (c.name != null && c.name.toLowerCase().contains(q)) filtered.add(c);
            } else if (showingFavs) {
                if (favIds.contains(c.id)) filtered.add(c);
            } else if ("ALL".equals(activeCategory) || activeCategory.equals(c.category)) {
                filtered.add(c);
            }
        }

        // Deduplicar variantes repetidas guardando todas as opções de qualidade
        Map<String, Channel> dedup = new LinkedHashMap<>();
        for (Channel c : filtered) {
            String key = channelGroupKey(c.name);
            Channel existing = dedup.get(key);
            if (existing == null) {
                c.variants = new ArrayList<>();
                c.variants.add(c);
                dedup.put(key, c);
            } else {
                if (channelQualityScore(c.name) > channelQualityScore(existing.name)) {
                    c.variants = existing.variants;
                    c.variants.add(c);
                    dedup.put(key, c);
                } else {
                    existing.variants.add(c);
                }
            }
        }
        visibleChannels = new ArrayList<>(dedup.values());

        btnTabPortugal.setSelected(!showingGroups && !showingFavs);
        btnTabFavs.setSelected(showingFavs);
        btnTabGroups.setSelected(showingGroups);

        String title = showingFavs ? "★ Favoritos" : (activeCategory.toUpperCase().contains("PORTUGAL") ? "🇵🇹 " + activeCategory : activeCategory);
        txtHeaderTitle.setText(title);
        txtHeaderSub.setText(visibleChannels.size() + " canais disponíveis");

        recyclerList.setAdapter(channelAdapter);
        channelAdapter.notifyDataSetChanged();
    }

    private void showGroupList() {
        Map<String, Integer> counts = new LinkedHashMap<>();
        for (Channel c : allChannels) {
            String cat = c.category != null ? c.category : "Geral";
            Integer cur = counts.get(cat);
            counts.put(cat, cur == null ? 1 : cur + 1);
        }

        List<CategoryItem> cats = new ArrayList<>();
        for (Map.Entry<String, Integer> e : counts.entrySet()) {
            cats.add(new CategoryItem(e.getKey(), e.getValue()));
        }
        Collections.sort(cats, (a, b) -> {
            boolean aPt = a.name.toUpperCase().contains("PORTUGAL");
            boolean bPt = b.name.toUpperCase().contains("PORTUGAL");
            if (aPt != bPt) return aPt ? -1 : 1;
            return 0;
        });

        btnTabPortugal.setSelected(false);
        btnTabFavs.setSelected(false);
        btnTabGroups.setSelected(true);

        txtHeaderTitle.setText("📂 Países e Grupos");
        txtHeaderSub.setText(cats.size() + " grupos encontrados");

        categoryAdapter.setItems(cats);
        recyclerList.setAdapter(categoryAdapter);
        recyclerList.requestFocus();
    }

    private String pickDefaultPortugalCategory(List<Channel> list) {
        for (Channel c : list) {
            if (c.category != null && c.category.equalsIgnoreCase("PORTUGAL")) return c.category;
        }
        for (Channel c : list) {
            if (c.category != null && c.category.toUpperCase().contains("PORTUGAL") && !c.category.toUpperCase().contains("LOW")) {
                return c.category;
            }
        }
        for (Channel c : list) {
            if (c.category != null && c.category.toUpperCase().contains("PORTUGAL")) return c.category;
        }
        return "ALL";
    }

    private void startInitialChannel() {
        if (visibleChannels.isEmpty()) return;
        String lastId = prefs.getString("last_channel_id", "");
        Channel target = visibleChannels.get(0);
        for (Channel c : visibleChannels) {
            if (c.id.equals(lastId)) {
                target = c;
                break;
            }
        }
        playChannel(target);
        recyclerList.post(() -> recyclerList.requestFocus());
    }

    private void syncXtreamChannels(boolean force) {
        if (xtreamServer.isEmpty() || xtreamUser.isEmpty() || xtreamPass.isEmpty()) {
            txtHeaderSub.setText("Sem conta Xtream configurada");
            return;
        }
        showLoading("A sincronizar canais de Portugal...");
        txtHeaderSub.setText("A sincronizar servidor...");
        executor.execute(() -> {
            try {
                String u = URLEncoder.encode(xtreamUser, "UTF-8");
                String p = URLEncoder.encode(xtreamPass, "UTF-8");

                String catsJson = httpGet(xtreamServer + "/player_api.php?username=" + u + "&password=" + p + "&action=get_live_categories");
                String streamsJson = httpGet(xtreamServer + "/player_api.php?username=" + u + "&password=" + p + "&action=get_live_streams");

                Map<String, String> catMap = new HashMap<>();
                JSONArray catsArr = new JSONArray(catsJson);
                for (int i = 0; i < catsArr.length(); i++) {
                    JSONObject o = catsArr.getJSONObject(i);
                    String id = o.optString("category_id", "");
                    String name = cleanCategory(o.optString("category_name", "Geral"));
                    if (!id.isEmpty()) catMap.put(id, name);
                }

                JSONArray streamsArr = new JSONArray(streamsJson);
                List<Channel> parsed = new ArrayList<>();
                JSONArray cacheArr = new JSONArray();

                for (int i = 0; i < streamsArr.length(); i++) {
                    JSONObject st = streamsArr.getJSONObject(i);
                    String streamId = st.optString("stream_id", "");
                    if (streamId.isEmpty()) continue;

                    Channel ch = new Channel();
                    ch.id = "xt-" + streamId;
                    ch.name = st.optString("name", "Canal " + streamId);
                    ch.category = catMap.getOrDefault(st.optString("category_id", ""), "TV em Direto");
                    ch.url = xtreamServer + "/live/" + u + "/" + p + "/" + streamId + ".m3u8";
                    ch.logo = st.optString("stream_icon", "");
                    parsed.add(ch);

                    JSONObject co = new JSONObject();
                    co.put("id", ch.id);
                    co.put("name", ch.name);
                    co.put("cat", ch.category);
                    co.put("url", ch.url);
                    co.put("logo", ch.logo);
                    cacheArr.put(co);
                }

                saveChannelsToCache(cacheArr.toString());

                mainHandler.post(() -> {
                    hideLoading();
                    allChannels = parsed;
                    showingGroups = false;
                    showingFavs = false;
                    activeCategory = pickDefaultPortugalCategory(allChannels);
                    showChannelList();
                    startInitialChannel();
                });
            } catch (Exception e) {
                mainHandler.post(() -> {
                    showLoading("Erro ao sincronizar: " + e.getMessage());
                    mainHandler.postDelayed(this::hideLoading, 3000);
                });
            }
        });
    }

    private String cleanCategory(String raw) {
        if (raw == null) return "Geral";
        String cleaned = raw.replaceAll("[★●•◆►▪▫■□]+", " ").replaceAll("\\s+", " ").trim();
        return cleaned.isEmpty() ? "Geral" : cleaned;
    }

    private String httpGet(String urlStr) throws Exception {
        Request req = new Request.Builder()
                .url(urlStr)
                .header("User-Agent", "VLC/3.0.20 LibVLC/3.0.20")
                .removeHeader("Referer")
                .removeHeader("Origin")
                .build();
        try (Response resp = getPrivateHttpClient().newCall(req).execute()) {
            if (!resp.isSuccessful() || resp.body() == null) {
                throw new Exception("HTTP " + resp.code());
            }
            return resp.body().string();
        }
    }

    private void saveChannelsToCache(String json) {
        try (FileOutputStream fos = new FileOutputStream(new File(getFilesDir(), CACHE_FILE))) {
            fos.write(json.getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) {}
    }

    private boolean loadChannelsFromCache() {
        File f = new File(getFilesDir(), CACHE_FILE);
        if (!f.exists()) return false;
        try (FileInputStream fis = new FileInputStream(f)) {
            byte[] data = new byte[(int) f.length()];
            int read = fis.read(data);
            if (read <= 0) return false;
            JSONArray arr = new JSONArray(new String(data, 0, read, StandardCharsets.UTF_8));
            List<Channel> list = new ArrayList<>();
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                Channel c = new Channel();
                c.id = o.optString("id");
                c.name = o.optString("name");
                c.category = o.optString("cat");
                c.url = o.optString("url");
                c.logo = o.optString("logo", "");
                list.add(c);
            }
            if (!list.isEmpty()) {
                allChannels = list;
                return true;
            }
        } catch (Exception ignored) {}
        return false;
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (isFullscreen) {
            if (fsDrawer.getVisibility() == View.VISIBLE) {
                if (keyCode == KeyEvent.KEYCODE_DPAD_RIGHT || keyCode == KeyEvent.KEYCODE_BACK) {
                    fsDrawer.setVisibility(View.GONE);
                    return true;
                }
                return super.onKeyDown(keyCode, event);
            }
            if (keyCode == KeyEvent.KEYCODE_DPAD_LEFT) {
                fsDrawer.setVisibility(View.VISIBLE);
                int idx = 0;
                if (currentChannel != null) {
                    for (int i = 0; i < visibleChannels.size(); i++) {
                        if (visibleChannels.get(i).id.equals(currentChannel.id)) { idx = i; break; }
                    }
                }
                final int targetIdx = idx;
                fsRecyclerList.scrollToPosition(targetIdx);
                fsRecyclerList.post(() -> {
                    RecyclerView.ViewHolder vh = fsRecyclerList.findViewHolderForAdapterPosition(targetIdx);
                    if (vh != null) vh.itemView.requestFocus();
                    else fsRecyclerList.requestFocus();
                });
                return true;
            }
            if (keyCode == KeyEvent.KEYCODE_DPAD_UP || keyCode == KeyEvent.KEYCODE_CHANNEL_UP) {
                zapChannel(-1);
                return true;
            }
            if (keyCode == KeyEvent.KEYCODE_DPAD_DOWN || keyCode == KeyEvent.KEYCODE_CHANNEL_DOWN) {
                zapChannel(1);
                return true;
            }
            if (keyCode == KeyEvent.KEYCODE_DPAD_CENTER || keyCode == KeyEvent.KEYCODE_ENTER) {
                showOsd();
                return true;
            }
            if (keyCode == KeyEvent.KEYCODE_BACK) {
                setFullscreen(false);
                return true;
            }
        } else if (keyCode == KeyEvent.KEYCODE_DPAD_RIGHT) {
            View focused = getCurrentFocus();
            if (focused != null && (focused == recyclerList || focused.getParent() == recyclerList)) {
                btnFullscreen.requestFocus();
                return true;
            }
        } else if (keyCode == KeyEvent.KEYCODE_DPAD_LEFT) {
            View focused = getCurrentFocus();
            if (focused == btnQuality) {
                recyclerList.requestFocus();
                return true;
            }
        } else if (keyCode == KeyEvent.KEYCODE_BACK && searchOverlay.getVisibility() == View.VISIBLE) {
            searchOverlay.setVisibility(View.GONE);
            recyclerList.requestFocus();
            return true;
        } else if (keyCode == KeyEvent.KEYCODE_BACK && showingGroups) {
            showingGroups = false;
            showChannelList();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    // =========================================================================
    // ADAPTERS NATIVOS ANDROID TV
    // =========================================================================
    class ChannelAdapter extends RecyclerView.Adapter<ChannelAdapter.VH> {
        class VH extends RecyclerView.ViewHolder {
            TextView txtNumber, txtName, txtCategory, txtLiveTag, txtFavStar, txtEpgNow;
            ImageView imgLogo;
            VH(View v) {
                super(v);
                txtNumber = v.findViewById(R.id.txtNumber);
                imgLogo = v.findViewById(R.id.imgLogo);
                txtName = v.findViewById(R.id.txtName);
                txtCategory = v.findViewById(R.id.txtCategory);
                txtLiveTag = v.findViewById(R.id.txtLiveTag);
                txtFavStar = v.findViewById(R.id.txtFavStar);
                txtEpgNow = v.findViewById(R.id.txtEpgNow);
            }
        }

        @NonNull
        @Override
        public VH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
            View v = LayoutInflater.from(parent.getContext()).inflate(R.layout.item_channel, parent, false);
            return new VH(v);
        }

        @Override
        public void onBindViewHolder(@NonNull VH h, int pos) {
            Channel ch = visibleChannels.get(pos);
            boolean isPlaying = currentChannel != null && currentChannel.id.equals(ch.id);
            h.txtNumber.setText(String.valueOf(pos + 1));
            h.txtName.setText(normalizeChannelBaseName(ch.name));
            h.txtCategory.setText(ch.category);
            h.txtLiveTag.setVisibility(isPlaying ? View.VISIBLE : View.GONE);
            h.txtFavStar.setVisibility(favIds.contains(ch.id) ? View.VISIBLE : View.GONE);
            String epg = epgCache.get(ch.id);
            if (epg != null && !epg.isEmpty()) {
                h.txtEpgNow.setText("▶ " + epg);
                h.txtEpgNow.setVisibility(View.VISIBLE);
            } else {
                h.txtEpgNow.setVisibility(View.GONE);
                fetchShortEpg(ch);
            }
            h.itemView.setSelected(isPlaying);
            loadChannelLogo(h.imgLogo, ch.logo);
            h.itemView.setOnClickListener(v -> {
                if (isPlaying && !isFullscreen) {
                    setFullscreen(true);
                } else {
                    playChannel(ch);
                }
            });
        }

        @Override
        public int getItemCount() {
            return visibleChannels.size();
        }
    }

    class CategoryAdapter extends RecyclerView.Adapter<CategoryAdapter.VH> {
        private List<CategoryItem> items = new ArrayList<>();

        void setItems(List<CategoryItem> list) {
            items = list;
            notifyDataSetChanged();
        }

        class VH extends RecyclerView.ViewHolder {
            TextView txtCatName, txtCatCount;
            VH(View v) {
                super(v);
                txtCatName = v.findViewById(R.id.txtCatName);
                txtCatCount = v.findViewById(R.id.txtCatCount);
            }
        }

        @NonNull
        @Override
        public VH onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
            View v = LayoutInflater.from(parent.getContext()).inflate(R.layout.item_category, parent, false);
            return new VH(v);
        }

        @Override
        public void onBindViewHolder(@NonNull VH h, int pos) {
            CategoryItem cat = items.get(pos);
            h.txtCatName.setText(cat.name);
            h.txtCatCount.setText(String.valueOf(cat.count));
            h.itemView.setSelected(cat.name.equals(activeCategory));
            h.itemView.setOnClickListener(v -> {
                activeCategory = cat.name;
                showingGroups = false;
                showingFavs = false;
                showChannelList();
                recyclerList.post(() -> recyclerList.requestFocus());
            });
        }

        @Override
        public int getItemCount() {
            return items.size();
        }
    }
}
