// Update member navigation when the session changes.
(async function () {
    const siteBrand = document.querySelector('.site-brand');
    if (!siteBrand) return;
    const feedLinks = [...document.querySelectorAll('[data-following-nav]')];
    const profileLink = document.querySelector('#community-my-profile');
    const badgeKey = userId => `community-feed-seen:${userId}`;
    const recentWindow = 7 * 24 * 60 * 60 * 1000;
    const chunkSize = 50;
    let userId = null;
    let badgeRequest = 0;
    let profileBadgeRequest = 0;
    let client;

    if (profileLink) {
        const badge = document.createElement('span');
        badge.className = 'feed-notifications-badge';
        badge.hidden = true;
        badge.setAttribute('aria-hidden', 'true');
        profileLink.append(badge);
    }

    feedLinks.forEach(link => {
        const badge = document.createElement('span');
        badge.className = 'feed-notifications-badge';
        badge.hidden = true;
        badge.setAttribute('aria-hidden', 'true');
        link.append(badge);
    });

    function setFeedBadge(unread, error = false) {
        feedLinks.forEach(link => {
            link.querySelector('.feed-notifications-badge').hidden = !unread;
            link.setAttribute('aria-label', error ? 'Feed, unable to check for new cards' : unread ? 'Feed, new cards' : 'Feed');
            link.title = error ? 'Unable to check for new cards. Refresh the page to try again.' : '';
        });
    }

    async function refreshFeedBadge() {
        if (!userId || !feedLinks.length) return;
        const request = ++badgeRequest;
        const currentUser = userId;
        try {
            const lastSeen = localStorage.getItem(badgeKey(currentUser));
            const cutoff = lastSeen || new Date(Date.now() - recentWindow).toISOString();
            const { data: follows, error: followsError } = await client.from('community_follows')
                .select('followed_id').eq('follower_id', currentUser);
            if (followsError) throw followsError;
            let unread = false;
            for (let offset = 0; offset < follows.length; offset += chunkSize) {
                const ids = follows.slice(offset, offset + chunkSize).map(follow => follow.followed_id);
                let createdQuery = client.from('community_cards').select('id')
                    .in('owner_id', follows.slice(offset, offset + chunkSize).map(follow => follow.followed_id));
                createdQuery = lastSeen
                    ? createdQuery.gt('created_at', cutoff)
                    : createdQuery.gte('created_at', cutoff);
                const { data, error } = await createdQuery.limit(1);
                if (error) throw error;
                if (data.length) {
                    unread = true;
                    break;
                }

                let photoQuery = client.from('community_cards').select('id')
                    .in('owner_id', ids);
                photoQuery = lastSeen
                    ? photoQuery.gt('photo_updated_at', cutoff)
                    : photoQuery.gte('photo_updated_at', cutoff);
                const photoResult = await photoQuery.limit(1);
                if (photoResult.error) {
                    if (!/photo_updated_at.*does not exist|column.*photo_updated_at/i.test(photoResult.error.message || '')) {
                        throw photoResult.error;
                    }
                } else if (photoResult.data.length) {
                    unread = true;
                    break;
                }
            }
            if (request === badgeRequest && userId === currentUser) setFeedBadge(unread);
        } catch (error) {
            if (request !== badgeRequest || userId !== currentUser) return;
            console.error('Unable to check for new feed cards:', error);
            setFeedBadge(false, true);
        }
    }

    async function countUnreadNotifications(notificationClient, recipientId) {
        async function count(table, column, recipientColumn, optional = false) {
            const { count, error } = await notificationClient.from(table)
                .select(column, { count: 'exact', head: true })
                .eq(recipientColumn, recipientId).eq('is_read', false);
            if (error) {
                if (optional && (error.code === 'PGRST205' || error.code === '42P01')) return 0;
                throw error;
            }
            return count;
        }
        const [favorites, follows, likes] = await Promise.all([
            count('community_favorite_notifications', 'id', 'recipient_id'),
            count('community_follows', 'follower_id', 'followed_id', true),
            count('community_like_notifications', 'id', 'recipient_id', true)
        ]);
        return favorites + follows + likes;
    }

    async function refreshProfileBadge() {
        if (!userId || !profileLink) return;
        const request = ++profileBadgeRequest;
        const currentUser = userId;
        try {
            const count = await countUnreadNotifications(client, currentUser);
            if (request !== profileBadgeRequest || currentUser !== userId) return;
            profileLink.querySelector('.feed-notifications-badge').hidden = count === 0;
            profileLink.setAttribute('aria-label', count ? 'My Profile, new notifications' : 'My Profile');
            profileLink.title = '';
        } catch (error) {
            if (request !== profileBadgeRequest || currentUser !== userId) return;
            console.error('Unable to check profile notifications:', error);
            profileLink.setAttribute('aria-label', 'My Profile, unable to check for new notifications');
            profileLink.title = 'Unable to check for new notifications. Refresh the page to try again.';
        }
    }

    window.communityNotificationBadge = {
        countUnread: countUnreadNotifications,
        refresh: refreshProfileBadge
    };

    window.communityFeedBadge = {
        markViewed(viewerId, newestCreatedAt) {
            if (!newestCreatedAt) return;
            const key = badgeKey(viewerId);
            const previous = localStorage.getItem(key);
            const newestTime = Date.parse(newestCreatedAt);
            const previousTime = previous ? Date.parse(previous) : NaN;
            if (!previous || newestTime > previousTime || (newestTime === previousTime && newestCreatedAt > previous)) {
                localStorage.setItem(key, newestCreatedAt);
            }
            refreshFeedBadge();
        }
    };

    function updateProfileLink(session) {
        userId = session?.user?.id || null;
        ++badgeRequest;
        ++profileBadgeRequest;
        setFeedBadge(false);
        if (profileLink) {
            profileLink.querySelector('.feed-notifications-badge').hidden = true;
            profileLink.setAttribute('aria-label', 'My Profile');
            profileLink.title = '';
        }
        siteBrand.href = session?.user
            ? `profile.html?user=${encodeURIComponent(session.user.id)}`
            : 'index.html';
        document.querySelectorAll('[data-favorites-nav], [data-following-nav]').forEach(link => {
            link.hidden = !session?.user;
        });
        document.querySelectorAll('[data-signin-nav]').forEach(link => {
            link.hidden = Boolean(session?.user);
        });
        if (userId) setTimeout(() => {
            refreshFeedBadge();
            refreshProfileBadge();
        }, 0);
    }

    try {
        client = window.getStoreSupabaseClient();
        const { data, error } = await client.auth.getSession();
        if (error) throw error;
        updateProfileLink(data.session);
        client.auth.onAuthStateChange((_event, session) => updateProfileLink(session));
        window.addEventListener('community-follow-changed', refreshFeedBadge);
        window.addEventListener('storage', event => {
            if (userId && event.key === badgeKey(userId)) refreshFeedBadge();
        });
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) {
                refreshFeedBadge();
                refreshProfileBadge();
            }
        });
        setInterval(() => {
            if (!document.hidden) refreshProfileBadge();
        }, 30000);
        setInterval(() => {
            if (!document.hidden) refreshFeedBadge();
        }, 60000);
    } catch (error) {
        console.error('Unable to set the member profile link:', error);
    }
})();
